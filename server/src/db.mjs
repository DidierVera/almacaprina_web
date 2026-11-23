// One PostgreSQL connection pool for the whole server.
import pg from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('Missing DATABASE_URL (server/.env).');
  process.exit(1);
}

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
pool.on('error', (err) => console.error('Idle database client error:', err.message));

export const query = (text, params) => pool.query(text, params);
