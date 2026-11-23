// Admin login.
//   POST /api/auth/login   { email, password } -> { accessToken, expiresIn, email }
//   GET  /api/auth/me      (with the token)    -> { email }
import { DUMMY_HASH, issueToken, requireAdmin, SESSION_SECONDS, verifyPassword } from './auth.mjs';
import { query } from './db.mjs';
import { clientIp, HttpError, rateLimiter, readJson } from './http.mjs';

const perIp = rateLimiter(20, 15 * 60 * 1000);
const perEmail = rateLimiter(8, 15 * 60 * 1000);

export const authRoutes = [
  ['POST', '/api/auth/login', async ({ req }) => {
    perIp(clientIp(req));
    const { email, password } = await readJson(req);
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || password.length > 200) {
      throw new HttpError(400, 'INVALID_CREDENTIALS');
    }
    const normalized = email.trim().toLowerCase();
    perEmail(normalized);

    const { rows } = await query('select id, email, password_hash from public.admin_users where email = $1', [normalized]);
    const admin = rows[0];
    const ok = await verifyPassword(password, admin?.password_hash ?? DUMMY_HASH);
    if (!admin || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS');
    return { status: 200, body: { accessToken: issueToken(admin), expiresIn: SESSION_SECONDS, email: admin.email } };
  }],

  ['GET', '/api/auth/me', requireAdmin(async ({ admin }) => ({ status: 200, body: { email: admin.email } }))],
];
