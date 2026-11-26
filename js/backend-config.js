// Which server the site talks to.
//   - On your computer (localhost) it uses the own backend in server/.
//     To compare with Supabase there, run in the browser console: localStorage.setItem('ac:backend', 'supabase')
//     (and localStorage.removeItem('ac:backend') to go back).
//   - Everywhere else (the published site) it keeps using Supabase until the own server is online.
//     The day of the change: set PUBLISHED_BACKEND to 'api' and API_URL to the server's https address.
const PUBLISHED_BACKEND = 'supabase';
const PUBLISHED_API_URL = '';
const LOCAL_API_URL = 'http://localhost:3000';

const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);

function localChoice() {
  try { return localStorage.getItem('ac:backend') === 'supabase' ? 'supabase' : 'api'; } catch { return 'api'; }
}

export const OWN_API = (isLocal ? localChoice() : PUBLISHED_BACKEND) === 'api';
/** On your computer only: localStorage.setItem('ac:api-url', 'http://localhost:3001') if the API runs on another port. */
function localApiUrl() {
  try { return localStorage.getItem('ac:api-url') || LOCAL_API_URL; } catch { return LOCAL_API_URL; }
}

export const API_URL = isLocal ? localApiUrl() : PUBLISHED_API_URL;
