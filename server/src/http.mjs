// Tiny HTTP helpers: JSON in/out, CORS, a body size limit and a per-IP rate limiter. No framework.
const MAX_BODY_BYTES = 100 * 1024;

export class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

/** Origins allowed to call the API from a browser (comma-separated in ALLOWED_ORIGINS). */
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));

export function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

export function send(res, status, body) {
  const json = JSON.stringify(body ?? null);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(json);
}

export async function readJson(req) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'JSON_REQUIRED');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw new HttpError(400, 'INVALID_JSON');
  }
}

/** The raw bytes of the request body (file uploads), up to `maxBytes`. */
export async function readBinary(req, maxBytes) {
  if (Number(req.headers['content-length'] ?? 0) > maxBytes) throw new HttpError(413, 'FILE_TOO_LARGE');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'FILE_TOO_LARGE');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'EMPTY_FILE');
  return Buffer.concat(chunks);
}

/** The caller's address. Behind a reverse proxy (nginx) set TRUST_PROXY=1 to read X-Forwarded-For. */
export function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** Allows `limit` hits per `windowMs` per key (in memory: fine for a single server process). */
export function rateLimiter(limit, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, times] of hits) { const recent = times.filter((t) => t > cutoff); if (recent.length) hits.set(key, recent); else hits.delete(key); }
  }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= limit) throw new HttpError(429, 'TOO_MANY_REQUESTS');
    recent.push(now);
    hits.set(key, recent);
  };
}
