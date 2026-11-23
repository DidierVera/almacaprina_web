// Files and Telegram routes.
//   POST /api/proofs?name=...                  (public) upload a payment proof (raw bytes, 5 MB) -> { path }
//   GET  /api/admin/proofs/sign?path=...       (admin)  short-lived link to see a proof -> { url }
//   GET  /api/files/proofs/:folder/:name       signed link (exp + sig), serves the proof
//   POST /api/admin/product-images?name=...    (admin)  upload a product photo (raw bytes, 2 MB) -> { url }
//   GET  /files/products/:name                 (public) product photos
//   POST /api/telegram/webhook                 Telegram button presses (secret header)
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { requireAdmin } from './auth.mjs';
import { ALLOWED, detectType, fileExists, LIMITS, MIME_BY_EXT, PUBLIC_URL, resolveFile, safeName, saveFile, signedUrl, verifySignature } from './files.mjs';
import { clientIp, HttpError, rateLimiter, readBinary, readJson } from './http.mjs';
import { handleUpdate } from './telegram.mjs';

const proofLimit = rateLimiter(10, 60 * 60 * 1000); // 10 uploads per hour per IP
const PROOF_PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,100}$/;
const PRODUCT_FILE = /^[A-Za-z0-9._-]{1,120}$/;

async function readUpload(req, bucket) {
  const bytes = await readBinary(req, LIMITS[bucket]);
  const type = detectType(bytes);
  if (!type || !ALLOWED[bucket].includes(type.ext)) throw new HttpError(415, 'UNSUPPORTED_FILE');
  return { bytes, type };
}

function serveFile(full, mime, { cache }) {
  return { status: 200, file: { path: full, headers: {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    'Cache-Control': cache,
  } } };
}

export const fileRoutes = [
  ['POST', '/api/proofs', async ({ req, url }) => {
    proofLimit(clientIp(req));
    const { bytes, type } = await readUpload(req, 'proofs');
    const path = `${randomUUID()}/${safeName(url.searchParams.get('name'), 'comprobante')}.${type.ext}`;
    await saveFile('proofs', path, bytes);
    return { status: 201, body: { path } };
  }],

  ['GET', '/api/admin/proofs/sign', requireAdmin(async ({ url }) => {
    const path = url.searchParams.get('path') ?? '';
    const full = PROOF_PATH.test(path) && resolveFile('proofs', path);
    if (!full || !(await fileExists(full))) throw new HttpError(404, 'NOT_FOUND');
    return { status: 200, body: { url: signedUrl('proofs', path) } };
  })],

  ['GET', '/api/files/proofs/:folder/:name', async ({ params, url }) => {
    const path = `${decodeURIComponent(params.folder)}/${decodeURIComponent(params.name)}`;
    if (!PROOF_PATH.test(path) || !verifySignature('proofs', path, url.searchParams.get('exp'), url.searchParams.get('sig'))) throw new HttpError(403, 'FORBIDDEN');
    const full = resolveFile('proofs', path);
    if (!full || !(await fileExists(full))) throw new HttpError(404, 'NOT_FOUND');
    return serveFile(full, MIME_BY_EXT[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream', { cache: 'private, no-store' });
  }],

  ['POST', '/api/admin/product-images', requireAdmin(async ({ req, url }) => {
    const { bytes, type } = await readUpload(req, 'products');
    const name = `${randomUUID()}.${type.ext}`;
    await saveFile('products', name, bytes);
    return { status: 201, body: { url: `${PUBLIC_URL}/files/products/${name}` } };
  })],

  ['GET', '/files/products/:name', async ({ params }) => {
    const name = decodeURIComponent(params.name);
    const full = PRODUCT_FILE.test(name) && resolveFile('products', name);
    if (!full || !(await fileExists(full))) throw new HttpError(404, 'NOT_FOUND');
    return serveFile(full, MIME_BY_EXT[name.split('.').pop().toLowerCase()] ?? 'application/octet-stream', { cache: 'public, max-age=31536000, immutable' });
  }],

  // Telegram sends the secret back on every call (see scripts/set-telegram-webhook.mjs).
  ['POST', '/api/telegram/webhook', async ({ req }) => {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? '';
    const given = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''));
    const expected = Buffer.from(secret);
    if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(403, 'FORBIDDEN');
    await handleUpdate(await readJson(req).catch(() => null)).catch((err) => console.error(err));
    return { status: 200, body: { ok: true } };
  }],
];
