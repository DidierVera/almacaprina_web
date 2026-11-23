// Creates the database (if missing) and applies db/schema.sql. Safe to run again.
//   cd server; npm install; copy .env.example .env (edit the password); npm run db:setup
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Missing DATABASE_URL. Copy server/.env.example to server/.env and edit it.');
  process.exit(1);
}

const target = new URL(url);
const dbName = decodeURIComponent(target.pathname.slice(1)) || 'almacaprina';
if (!/^[a-z0-9_]+$/.test(dbName)) {
  console.error('The database name may only contain lowercase letters, digits and "_".');
  process.exit(1);
}

// 1. Create the database from the maintenance database "postgres"
const admin = new URL(url);
admin.pathname = '/postgres';
const first = new pg.Client({ connectionString: admin.toString() });
await first.connect();
const found = await first.query('select 1 from pg_database where datname = $1', [dbName]);
if (found.rowCount === 0) {
  await first.query(`create database ${dbName}`);
  console.log(`Database "${dbName}" created.`);
} else {
  console.log(`Database "${dbName}" already exists.`);
}
await first.end();

// 2. Apply the schema
const sql = await readFile(join(dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');
const db = new pg.Client({ connectionString: url });
await db.connect();
await db.query(sql);
const tables = await db.query("select table_name from information_schema.tables where table_schema = 'public' order by 1");
const functions = await db.query("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1");
console.log('Tables:   ', tables.rows.map((r) => r.table_name).join(', '));
console.log('Functions:', functions.rows.map((r) => r.proname).join(', '));
await db.end();
console.log('Schema applied.');
