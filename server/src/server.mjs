// Alma Caprina API. Run:  cd server; npm start   (or npm run dev to restart on every change)
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { applyCors, HttpError, send } from './http.mjs';
import { adminRoutes } from './routes-admin.mjs';
import { authRoutes } from './routes-auth.mjs';
import { fileRoutes } from './routes-files.mjs';
import { publicRoutes } from './routes-public.mjs';

const ROUTES = [...publicRoutes, ...authRoutes, ...adminRoutes, ...fileRoutes].map(([method, pattern, handler]) => ({
  method,
  handler,
  regex: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
}));

const server = createServer(async (req, res) => {
  applyCors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  try {
    const url = new URL(req.url, 'http://localhost');
    let known = false;
    for (const route of ROUTES) {
      const match = route.regex.exec(url.pathname);
      if (!match) continue;
      known = true;
      if (route.method !== req.method) continue;
      const { status, body, file } = await route.handler({ req, url, params: { ...match.groups } });
      if (file) {
        const size = (await stat(file.path)).size;
        res.writeHead(status, { ...file.headers, 'Content-Length': size });
        await pipeline(createReadStream(file.path), res);
      } else {
        send(res, status, body);
      }
      return;
    }
    throw new HttpError(known ? 405 : 404, known ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND');
  } catch (err) {
    if (err instanceof HttpError) { send(res, err.status, { error: err.code }); return; }
    // P0001 = RAISE EXCEPTION in the database: a business rule with a stable English code (e.g. OUT_OF_COVERAGE)
    if (err.code === 'P0001' && /^[A-Z_]+$/.test(err.message)) { send(res, 400, { error: err.message }); return; }
    console.error(err);
    send(res, 500, { error: 'UNKNOWN' });
  }
});

server.requestTimeout = 15_000;
const port = Number(process.env.PORT) || 3000;
// HOST=127.0.0.1 on the server: only the web server (nginx) reaches the API
server.listen(port, process.env.HOST || undefined, () => console.log(`API listening on http://localhost:${port}`));
