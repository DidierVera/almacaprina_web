// End-to-end check of proofs, product photos, signed links and Telegram (against a FAKE Telegram server).
//   npm run test:files
// Everything it creates is removed at the end.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { hashPassword } from '../src/auth.mjs';

const API_PORT = 3102;
const TG_PORT = 3199;
const B = `http://localhost:${API_PORT}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const email = `e2e-${Date.now()}@example.test`;
const password = 'e2e-password-12345';
await db.query('insert into public.admin_users (email, password_hash) values ($1, $2)', [email, await hashPassword(password)]);

// Fake Telegram: records every call
const telegramCalls = [];
const fake = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  telegramCalls.push({ method: req.url.split('/').pop(), multipart: String(req.headers['content-type']).startsWith('multipart/'), raw });
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"result":{"username":"test_bot"}}');
});
await new Promise((r) => fake.listen(TG_PORT, r));

const filesDir = await mkdtemp(join(tmpdir(), 'ac-files-'));
const srv = spawn('node', ['--env-file=.env', 'src/server.mjs'], {
  cwd: new URL('..', import.meta.url), stdio: 'ignore',
  env: { ...process.env, PORT: String(API_PORT), PUBLIC_URL: B, FILES_DIR: filesDir, TELEGRAM_API_BASE: `http://localhost:${TG_PORT}`,
    TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '42', TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-for-tests', SITE_URL: 'https://example.test' },
});
await new Promise((r) => setTimeout(r, 2000));

let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); };
const json = async (res) => ({ status: res.status, data: await res.json().catch(() => null) });

const settingsBefore = (await db.query("select value from public.settings where key = 'payments'")).rows[0].value;
let orderId = null;
try {
  const login = await json(await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }));
  const auth = { authorization: `Bearer ${login.data.accessToken}` };

  // ---- proof upload ----
  const up = await json(await fetch(`${B}/api/proofs?name=Mi%20comprobante%20%C3%A1.jpg`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG }));
  check('subir comprobante (PNG)', up.status === 201 && /^[0-9a-f-]{36}\/Mi_comprobante_a\.png$/.test(up.data?.path), up.data?.path);
  const text = await json(await fetch(`${B}/api/proofs`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'esto no es una imagen' }));
  check('archivo que no es imagen → 415', text.status === 415);
  const fake_ext = await json(await fetch(`${B}/api/proofs?name=virus.png`, { method: 'POST', body: Buffer.from('MZ-ejecutable-falso') }));
  check('contenido falso con nombre .png → 415', fake_ext.status === 415);
  const big = await json(await fetch(`${B}/api/proofs`, { method: 'POST', body: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]) }));
  check('más de 5 MB → 413', big.status === 413);

  // ---- signed link ----
  check('firmar sin sesión → 401', (await fetch(`${B}/api/admin/proofs/sign?path=${up.data.path}`)).status === 401);
  const sign = await json(await fetch(`${B}/api/admin/proofs/sign?path=${encodeURIComponent(up.data.path)}`, { headers: auth }));
  check('enlace firmado', sign.status === 200 && sign.data.url.includes('sig='));
  const shown = await fetch(sign.data.url);
  check('enlace firmado sirve la imagen', shown.status === 200 && shown.headers.get('content-type') === 'image/png' && Buffer.from(await shown.arrayBuffer()).equals(PNG));
  check('firma alterada → 403', (await fetch(sign.data.url.replace(/sig=./, 'sig=x'))).status === 403);
  check('sin firma → 403', (await fetch(`${B}/api/files/proofs/${up.data.path}`)).status === 403);

  // ---- product photo ----
  const noAuth = await fetch(`${B}/api/admin/product-images`, { method: 'POST', body: PNG });
  check('foto de producto sin sesión → 401', noAuth.status === 401);
  const img = await json(await fetch(`${B}/api/admin/product-images`, { method: 'POST', headers: auth, body: PNG }));
  check('foto de producto', img.status === 201 && img.data.url.startsWith(`${B}/files/products/`), img.data?.url);
  const pub = await fetch(img.data.url);
  check('foto pública sin sesión', pub.status === 200 && pub.headers.get('content-type') === 'image/png');
  check('ruta fuera de la carpeta → 404', (await fetch(`${B}/files/products/..%2F..%2F.env`)).status === 404);

  // ---- order with proof + Telegram ----
  const cfg = (await json(await fetch(`${B}/api/config`))).data;
  if (!cfg.payments?.transfer?.enabled) {
    await db.query(`update public.settings set value = jsonb_set(value, '{transfer,enabled}', 'true') where key = 'payments'`);
  }
  const hub = (cfg.routes?.length ? cfg.shipping.hubs.find((h) => h.label === cfg.routes[0].hub) : null) ?? cfg.shipping.hubs?.[0] ?? cfg.shipping.origin;
  const product = (await json(await fetch(`${B}/api/products`))).data[0];
  const order = await json(await fetch(`${B}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    customer: { name: 'Prueba E2E', phone: '3000000000', address: 'Calle 1 # 2-3', neighborhood: 'Centro', city: 'Test' },
    items: [{ id: product.id, qty: 1 }], delivery: { lat: hub.lat + 0.002, lng: hub.lng + 0.002 },
    payment: { method: 'transfer', proofPath: up.data.path }, consent: { accepted: true, version: 'test' },
  }) }));
  check('pedido por transferencia con comprobante', order.status === 201, order.data?.error ?? order.data?.number);
  orderId = (await db.query('select id from public.orders where number = $1', [order.data.number])).rows[0]?.id;
  await new Promise((r) => setTimeout(r, 800));
  const names = telegramCalls.map((c) => c.method);
  check('Telegram recibió mensaje + foto', names.includes('sendMessage') && names.includes('sendPhoto'), `(${names.join(', ')})`);
  const photo = telegramCalls.find((c) => c.method === 'sendPhoto');
  check('la foto va como archivo con botones de pago', photo?.multipart && photo.raw.includes(`pay:${orderId}`) && photo.raw.includes(`reject:${orderId}`));

  // ---- webhook (button press) ----
  const hook = (body, secret = 'webhook-secret-for-tests') => fetch(`${B}/api/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(body) });
  const press = (action, chat = 42) => ({ callback_query: { id: 'cb1', from: { first_name: 'Dueña' }, message: { chat: { id: chat }, message_id: 7, caption: 'Comprobante' }, data: `${action}:${orderId}` } });
  check('webhook con secreto malo → 403', (await hook(press('pay'), 'otro')).status === 403);
  await hook(press('pay', 999));
  check('chat no autorizado: no cambia nada', (await db.query('select payment_status from public.orders where id = $1', [orderId])).rows[0].payment_status === 'under_review');
  check('webhook confirma pago → 200', (await hook(press('pay'))).status === 200);
  const after = (await db.query('select payment_status, status from public.orders where id = $1', [orderId])).rows[0];
  check('pago confirmado y pedido confirmado', after.payment_status === 'paid' && after.status === 'confirmed', JSON.stringify(after));
  check('Telegram: respuesta + mensaje editado', telegramCalls.some((c) => c.method === 'editMessageCaption' && c.raw.includes('Pago confirmado por Dueña')));
  await hook(press('reject'));
  check('no revierte un pago ya resuelto', (await db.query('select payment_status from public.orders where id = $1', [orderId])).rows[0].payment_status === 'paid');

  // ---- linking another phone ----
  const adminCall = async (method, path, body) => json(await fetch(B + path, { method, headers: { ...auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }));
  const newCode = async (name) => (await adminCall('POST', '/api/admin/telegram/links', { name })).data?.url?.split('start=')[1];
  const start = (code, chat) => hook({ message: { text: `/start ${code}`, chat: { id: chat, type: 'private' }, from: { first_name: 'X' } } });
  const recipients = async () => (await adminCall('GET', '/api/admin/telegram')).data.recipients;

  check('vincular sin sesión → 401', (await fetch(`${B}/api/admin/telegram`)).status === 401);
  const code = await newCode('Segundo');
  check('crea enlace para el bot', !!code);
  await start(code, 777);
  check('el teléfono queda vinculado', (await recipients()).some((r) => r.name === 'Segundo'));
  await start(code, 888);
  check('el enlace sirve una sola vez', (await recipients()).length === 1);
  await start('codigo-inventado-123', 888);
  check('código inventado no vincula', (await recipients()).length === 1);

  // ---- offers ----
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString();
  const offer = { name: 'Oferta E2E', detail: '1 litro', price: 5000, compare_at_price: 15000, offer_starts_at: day(-1), offer_ends_at: day(1), offer_stock: 3, offer_max_per_order: 2 };
  const save = (patch = {}) => adminCall('PUT', '/api/admin/offers/offer-e2e', { ...offer, ...patch });
  const buy = async (...qtys) => json(await fetch(`${B}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    customer: { name: 'Prueba E2E', phone: '3000000000', address: 'Calle 1 # 2-3', neighborhood: 'Centro', city: 'Test' },
    items: qtys.map((qty) => ({ id: 'offer-e2e', qty })), delivery: { lat: hub.lat + 0.002, lng: hub.lng + 0.002 },
    payment: { method: 'transfer', proofPath: up.data.path }, consent: { accepted: true, version: 'test' },
  }) }));
  const listed = async () => (await json(await fetch(`${B}/api/products`))).data.find((p) => p.id === 'offer-e2e');

  check('fin antes del inicio → 400', (await save({ offer_ends_at: day(-2) })).status === 400);
  check('crea la oferta', (await save()).status === 200);
  check('la oferta sale en la tienda con sus unidades', (await listed())?.offer_remaining === 3);
  check('más del máximo → OFFER_LIMIT', (await buy(3)).data?.error === 'OFFER_LIMIT');
  check('máximo repartido en líneas → OFFER_LIMIT', (await buy(1, 1, 1)).data?.error === 'OFFER_LIMIT');
  const before = telegramCalls.length;
  check('compra dentro del plazo', (await buy(2)).status === 201);
  await new Promise((r) => setTimeout(r, 800));
  const sentTo = (chat) => telegramCalls.slice(before).some((c) => c.method === 'sendMessage' && c.raw.includes(`"chat_id":"${chat}"`));
  check('el pedido llega a los dos teléfonos', sentTo(42) && sentTo(777));
  check('sin unidades suficientes → OFFER_SOLD_OUT', (await buy(2)).data?.error === 'OFFER_SOLD_OUT');
  await save({ offer_deliver_by: day(-1).slice(0, 10) });
  check('entrega fuera de plazo → OFFER_DELIVERY_DATE', (await buy(1)).data?.error === 'OFFER_DELIVERY_DATE');
  await save({ offer_starts_at: day(-3), offer_ends_at: day(-2) });
  check('oferta vencida → OFFER_ENDED', (await buy(1)).data?.error === 'OFFER_ENDED');
  check('oferta vencida no sale en la tienda', !(await listed()));
  await save({ offer_starts_at: day(1), offer_ends_at: day(2) });
  check('oferta programada aún no sale', !(await listed()));

  const [second] = await recipients();
  check('quitar el teléfono', (await adminCall('DELETE', `/api/admin/telegram/recipients/${second.id}`)).status === 200);
  await hook(press('pay', 777));
  check('el teléfono quitado ya no puede usar los botones', telegramCalls.at(-1).raw.includes('No autorizado'));
} finally {
  await db.query("delete from public.orders where id in (select order_id from public.order_items where product_id = 'offer-e2e')");
  await db.query("delete from public.products where id = 'offer-e2e'");
  await db.query("delete from public.telegram_recipients where chat_id in ('777', '888')");
  if (orderId) await db.query('delete from public.orders where id = $1', [orderId]);
  await db.query("update public.settings set value = $1::jsonb where key = 'payments'", [JSON.stringify(settingsBefore)]);
  await db.query('delete from public.admin_users where email = $1', [email]);
  await db.end();
  srv.kill();
  fake.close();
  await rm(filesDir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nAll file and Telegram checks passed (everything created was removed).');
process.exitCode = fails ? 1 : 0;
