// Admin authentication with Node's own crypto (no extra packages):
//  - passwords: scrypt with a random salt, stored as "scrypt$N$r$p$salt$hash"
//  - sessions:  HS256 JSON Web Token signed with JWT_SECRET (a random string of 32+ characters, kept in server/.env)
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './http.mjs';

const scryptAsync = promisify(scrypt);
const COST = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;
export const SESSION_SECONDS = 12 * 60 * 60;

const b64 = (buffer) => Buffer.from(buffer).toString('base64url');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH, COST);
  return ['scrypt', COST.N, COST.r, COST.p, b64(salt), b64(hash)].join('$');
}

export async function verifyPassword(password, stored) {
  const [scheme, n, r, p, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected);
}

/** A real hash to compare against when the e-mail does not exist, so both cases take the same time. */
export const DUMMY_HASH = await hashPassword(randomBytes(8).toString('hex'));

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('JWT_SECRET must be set in server/.env (32+ random characters).');
  return value;
}
secret(); // fail at start-up, not at the first login

const sign = (data) => createHmac('sha256', secret()).update(data).digest('base64url');

export function issueToken(admin) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub: admin.id, email: admin.email, iat: now, exp: now + SESSION_SECONDS }));
  return `${head}.${body}.${sign(`${head}.${body}`)}`;
}

export function verifyToken(token) {
  const [head, body, signature] = String(token).split('.');
  if (!head || !body || !signature) return null;
  const expected = Buffer.from(sign(`${head}.${body}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    if (JSON.parse(Buffer.from(head, 'base64url')).alg !== 'HS256') return null;
    const claims = JSON.parse(Buffer.from(body, 'base64url'));
    return claims.exp > Math.floor(Date.now() / 1000) ? claims : null;
  } catch {
    return null;
  }
}

/** Wraps a handler so it only runs for a signed-in admin; the handler receives `admin` ({ id, email }). */
export const requireAdmin = (handler) => async (ctx) => {
  const header = String(ctx.req.headers.authorization ?? '');
  const claims = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
  if (!claims) throw new HttpError(401, 'UNAUTHORIZED');
  return handler({ ...ctx, admin: { id: claims.sub, email: claims.email } });
};
