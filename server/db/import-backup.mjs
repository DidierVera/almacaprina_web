// Loads a backup made by scripts/backup.mjs into the local database (products, settings, orders...).
//   npm run db:import                         (newest folder in ../backups)
//   npm run db:import -- ../backups/2026-11-22
// It REPLACES the products, settings and orders of the local database with the backup's (the schema's sample data included).
import { cp, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { FILES_DIR, PUBLIC_URL } from '../src/files.mjs';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Missing DATABASE_URL (server/.env).'); process.exit(1); }

const backups = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backups');
let folder = process.argv[2] ? resolve(process.argv[2]) : null;
if (!folder) {
  const dated = (await readdir(backups, { withFileTypes: true })).filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)).map((e) => e.name).sort();
  if (!dated.length) { console.error('No backups found in', backups); process.exit(1); }
  folder = join(backups, dated.at(-1));
}
console.log('Importing from', folder);

// table, primary-key columns for "skip if present", columns the database computes itself, identity columns
const PLAN = [
  { table: 'products', conflict: 'id', skip: [], trigger: 'products_price_log' }, // price_history is imported as is
  { table: 'settings', conflict: 'key', skip: [] },
  { table: 'price_history', conflict: 'id', skip: [], identity: true },
  { table: 'orders', conflict: 'id', skip: ['number'] },                         // "number" is generated from seq
  { table: 'order_items', conflict: 'id', skip: [], identity: true },
];
// The old "admins" table pointed at Supabase users: admins are created again with the new login (stage 3).

const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  await db.query('begin');
  // The schema seeds sample products and settings: replace everything with the backup's data.
  await db.query('truncate public.order_items, public.orders, public.price_history, public.products, public.settings restart identity');
  for (const step of PLAN) {
    const rows = JSON.parse(await readFile(join(folder, `${step.table}.json`), 'utf8'));
    if (!rows.length) { console.log(`${step.table}: 0 rows`); continue; }
    const columns = Object.keys(rows[0]).filter((c) => !step.skip.includes(c));
    const list = columns.map((c) => `"${c}"`).join(', ');
    if (step.trigger) await db.query(`alter table public.${step.table} disable trigger ${step.trigger}`);
    const result = await db.query(
      `insert into public.${step.table} (${list}) ${step.identity ? 'overriding system value' : ''}
       select ${list} from jsonb_populate_recordset(null::public.${step.table}, $1::jsonb)
       on conflict (${step.conflict}) do nothing`,
      [JSON.stringify(rows)],
    );
    if (step.trigger) await db.query(`alter table public.${step.table} enable trigger ${step.trigger}`);
    console.log(`${step.table}: ${result.rowCount} of ${rows.length} rows imported`);
  }
  // Keep the counters going after the imported rows
  await db.query("select setval('public.order_seq', greatest((select coalesce(max(seq), 0) from public.orders), 1), (select count(*) > 0 from public.orders))");
  await db.query("select setval(pg_get_serial_sequence('public.price_history', 'id'), greatest((select coalesce(max(id), 0) from public.price_history), 1), (select count(*) > 0 from public.price_history))");
  await db.query("select setval(pg_get_serial_sequence('public.order_items', 'id'), greatest((select coalesce(max(id), 0) from public.order_items), 1), (select count(*) > 0 from public.order_items))");
  // Product photos that lived in Supabase Storage now live on this server: point the products to the new address.
  const fixed = await db.query(
    `update public.products set image_url = $1 || regexp_replace(image_url, '^.*/storage/v1/object/public/products/', '')
      where image_url like '%/storage/v1/object/public/products/%'`,
    [`${PUBLIC_URL}/files/products/`]);
  if (fixed.rowCount) console.log(`products: ${fixed.rowCount} image addresses now point to ${PUBLIC_URL}/files/products/`);
  await db.query('commit');

  // Photos and proofs downloaded by scripts/backup.mjs go to the server's files folder
  const source = join(dirname(folder), 'files');
  if (await stat(source).then((s) => s.isDirectory(), () => false)) {
    await cp(source, FILES_DIR, { recursive: true, force: false, errorOnExist: false });
    console.log(`Files copied to ${FILES_DIR}`);
  }
  console.log('Done.');
} catch (err) {
  await db.query('rollback').catch(() => {});
  console.error('Import failed, nothing was changed:', err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
