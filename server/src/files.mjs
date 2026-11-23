// Files on the server's disk (replaces Supabase Storage):
//   <FILES_DIR>/proofs/<uuid>/<name>   payment proofs: private, only reachable through short-lived signed links
//   <FILES_DIR>/products/<name>        product photos: public
// FILES_DIR defaults to server/storage (ignored by git). Back this folder up together with the database.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './http.mjs';

export const FILES_DIR = resolve(process.env.FILES_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'storage'));
export const PUBLIC_URL = (process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

export const LIMITS = { proofs: 5 * 1024 * 1024, products: 2 * 1024 * 1024 };

/** What a file really is, from its first bytes (the name and the Content-Type the browser sends are not trusted). */
export function detectType(buf) {
  const startsWith = (...bytes) => bytes.every((b, i) => buf[i] === b);
  if (startsWith(0xff, 0xd8, 0xff)) return { ext: 'jpg', mime: 'image/jpeg' };
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { ext: 'png', mime: 'image/png' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.toString('ascii', 0, 5) === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
  if (buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(buf.toString('ascii', 8, 12))) return { ext: 'heic', mime: 'image/heic' };
  return null;
}
export const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', heic: 'image/heic' };

export const ALLOWED = { proofs: ['jpg', 'png', 'webp', 'heic', 'pdf'], products: ['jpg', 'png', 'webp'] };

/** Absolute path of a stored file, or null when `relPath` tries to leave the bucket folder. */
export function resolveFile(bucket, relPath) {
  const root = join(FILES_DIR, bucket);
  const full = resolve(root, relPath);
  return full.startsWith(root + sep) ? full : null;
}

export async function saveFile(bucket, relPath, buffer) {
  const full = resolveFile(bucket, relPath);
  if (!full) throw new HttpError(400, 'INVALID_PATH');
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer, { flag: 'wx' }); // never overwrite
  return full;
}

export const fileExists = (full) => stat(full).then((s) => s.isFile(), () => false);

/** A file name that is safe to store and to put in a URL. */
export const safeName = (name, fallback) => String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || fallback;

/* ---- signed links for private files ---- */
const secret = () => process.env.JWT_SECRET;
const signature = (bucket, relPath, exp) => createHmac('sha256', secret()).update(`file:${bucket}/${relPath}:${exp}`).digest('base64url');

export function signedUrl(bucket, relPath, seconds = 600) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const path = relPath.split('/').map(encodeURIComponent).join('/');
  return `${PUBLIC_URL}/api/files/${bucket}/${path}?exp=${exp}&sig=${signature(bucket, relPath, exp)}`;
}

export function verifySignature(bucket, relPath, exp, sig) {
  if (!/^\d+$/.test(String(exp)) || Number(exp) < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(signature(bucket, relPath, exp));
  const given = Buffer.from(String(sig ?? ''));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
