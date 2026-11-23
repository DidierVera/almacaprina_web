// One PostgreSQL connection pool for the whole server.
import pg from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('Missing DATABASE_URL (server/.env).');
  process.exit(1);
}

// JSON-friendly values: dates stay "2026-11-24" (not a Date at local midnight), numbers are numbers.
pg.types.setTypeParser(1082, (value) => value);        // date
pg.types.setTypeParser(1700, (value) => Number(value)); // numeric
pg.types.setTypeParser(20, (value) => Number(value));   // bigint

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
pool.on('error', (err) => console.error('Idle database client error:', err.message));

export const query = (text, params) => pool.query(text, params);
