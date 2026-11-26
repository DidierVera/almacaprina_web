// Client of the own backend (server/). Errors carry the server's English code as message and the HTTP status.
import { API_URL } from './backend-config.js';

let tokenProvider = null;
/** The admin panel registers how to get its session token (see admin/auth.js). */
export const setApiTokenProvider = (provider) => { tokenProvider = provider; };

/**
 * @param {string} path e.g. '/api/products'
 * @param {{method?: string, json?: any, file?: Blob, auth?: boolean}} [options]
 *   `json` sends a JSON body, `file` sends the raw file; `auth` adds the admin's token.
 */
export async function api(path, { method = 'GET', json, file, auth = false } = {}) {
  const headers = {};
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (file) { headers['Content-Type'] = file.type || 'application/octet-stream'; body = file; }
  if (auth) {
    const token = await tokenProvider?.();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_URL}${path}`, { method, headers, body });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(data?.error ?? `HTTP_${res.status}`);
    error.status = res.status;
    throw error;
  }
  return data;
}
