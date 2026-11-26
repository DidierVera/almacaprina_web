// Helper to try the site by hand or in a browser test: starts a second API on port 3103 with a temporary admin,
// without sending real Telegram messages. Stop it with Ctrl+C (or by creating the stop file): it then removes
// the temporary admin and the orders created meanwhile.
//   npm run test:browser
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import pg from 'pg';
import { hashPassword } from '../src/auth.mjs';

const stopFile = new URL('../.browser-session-stop', import.meta.url);
const email = 'browser-test@example.test';
const password = 'browser-test-password';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await rm(stopFile, { force: true });
const startedAt = (await db.query('select now() as t')).rows[0].t;
await db.query(
  'insert into public.admin_users (email, password_hash) values ($1, $2) on conflict (email) do update set password_hash = excluded.password_hash',
  [email, await hashPassword(password)]);

const srv = spawn('node', ['--env-file=.env', 'src/server.mjs'], {
  cwd: new URL('..', import.meta.url), stdio: 'inherit',
  env: { ...process.env, PORT: '3103', PUBLIC_URL: 'http://localhost:3103', TELEGRAM_API_BASE: 'http://localhost:1' },
});
console.log(`Test admin: ${email} / ${password}`);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  srv.kill();
  const removed = await db.query('delete from public.orders where created_at >= $1', [startedAt]);
  await db.query('delete from public.admin_users where email = $1', [email]);
  await db.end();
  await rm(stopFile, { force: true });
  console.log(`Test session closed: ${removed.rowCount} test order(s) and the test admin removed.`);
  process.exit(0);
}
process.on('SIGINT', close);
setInterval(() => { if (existsSync(stopFile)) close(); }, 1000);

