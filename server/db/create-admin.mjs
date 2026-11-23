// Creates (or changes the password of) an admin of the panel.
//   npm run admin:create -- tucorreo@gmail.com
// The password is asked in the terminal (it is not shown) and stored only as a hash.
import pg from 'pg';
import { hashPassword } from '../src/auth.mjs';

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run admin:create -- your@email.com');
  process.exit(1);
}

function askPassword(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { stdin.setRawMode?.(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n'); resolve(value); return; }
        if (ch === '\u0003') process.exit(130);                          // Ctrl+C
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);   // backspace
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const password = await askPassword('Password (12+ characters): ');
const again = await askPassword('Repeat it: ');
if (password !== again) { console.error('The passwords do not match.'); process.exit(1); }
if (password.length < 12) { console.error('Use at least 12 characters.'); process.exit(1); }

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query(
  `insert into public.admin_users (email, password_hash) values ($1, $2)
   on conflict (email) do update set password_hash = excluded.password_hash`,
  [email, await hashPassword(password)],
);
await db.end();
console.log(`Admin ${email} is ready.`);
