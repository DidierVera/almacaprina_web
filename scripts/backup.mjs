// Weekly backup of the shop's data, to your own computer (never to git: the repository is public).
//   PowerShell:  $env:SUPABASE_SECRET_KEY='...'; node scripts/backup.mjs
// The secret key (Supabase > Project Settings > API Keys > "secret", or the legacy service_role) is read from an
// environment variable so it never ends up in a file. It bypasses row security: keep it private.
//
// Result, in backups/ (ignored by git):
//   backups/<date>/<table>.json    each table, complete
//   backups/<date>/schema.sql      a copy of the schema, to rebuild the structure and functions
//   backups/files/<bucket>/...     payment proofs and product photos (only new ones are downloaded)
// The newest KEEP dated folders are kept; older ones are deleted.
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPABASE_URL } from '../js/supabase-config.js';

const KEY = process.env.SUPABASE_SECRET_KEY;
if (!KEY) {
  console.error('Missing SUPABASE_SECRET_KEY (see the comment at the top of this file).');
  process.exit(1);
}

const KEEP = 8;
const TABLES = ['admins', 'products', 'price_history', 'settings', 'orders', 'order_items'];
const BUCKETS = ['proofs', 'products'];
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'backups');
const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10); // Bogotá date

const headers = { apikey: KEY, ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}) };
const api = (path, init = {}) => fetch(`${SUPABASE_URL}${path}`, { ...init, headers: { ...headers, ...init.headers } });

async function fetchAll(table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const res = await api(`/rest/v1/${table}?select=*`, { headers: { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

/** Every file path in a bucket (the first level may be folders: one per order). */
async function listFiles(bucket, prefix = '') {
  const res = await api(`/storage/v1/object/list/${bucket}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
  });
  if (!res.ok) throw new Error(`${bucket}: ${res.status} ${await res.text()}`);
  const items = await res.json();
  const files = [];
  for (const item of items) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id) files.push(path); else files.push(...await listFiles(bucket, path)); // no id = folder
  }
  return files;
}

const exists = (path) => stat(path).then(() => true, () => false);

const dir = join(OUT, today);
await mkdir(dir, { recursive: true });

for (const table of TABLES) {
  const rows = await fetchAll(table);
  await writeFile(join(dir, `${table}.json`), JSON.stringify(rows, null, 2));
  console.log(`${table}: ${rows.length} rows`);
}
await copyFile(join(ROOT, 'supabase', 'schema.sql'), join(dir, 'schema.sql'));

for (const bucket of BUCKETS) {
  let downloaded = 0;
  const files = await listFiles(bucket);
  for (const path of files) {
    const target = join(OUT, 'files', bucket, ...path.split('/'));
    if (await exists(target)) continue;
    const res = await api(`/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`);
    if (!res.ok) { console.warn(`  could not download ${bucket}/${path}: ${res.status}`); continue; }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(await res.arrayBuffer()));
    downloaded++;
  }
  console.log(`${bucket}: ${files.length} files (${downloaded} new)`);
}

// Keep only the newest backups
const folders = (await readdir(OUT, { withFileTypes: true })).filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)).map((e) => e.name).sort();
for (const old of folders.slice(0, Math.max(0, folders.length - KEEP))) await rm(join(OUT, old), { recursive: true });

console.log(`\nBackup saved in ${dir}`);
