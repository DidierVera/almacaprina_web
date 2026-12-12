import { spawn } from 'node:child_process';
import pg from 'pg';
import { hashPassword } from '../src/auth.mjs';

const email = `e2e-${Date.now()}@example.test`;
const password = 'e2e-password-12345';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('insert into public.admin_users (email, password_hash) values ($1, $2)', [email, await hashPassword(password)]);

const srv = spawn('node', ['--env-file=.env', 'src/server.mjs'], { cwd: new URL('..', import.meta.url), stdio: 'ignore', env: { ...process.env, PORT: '3101' } });
await new Promise((r) => setTimeout(r, 2000));
const B = 'http://localhost:3101';
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(B + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); };

try {
  check('sin token â†’ 401', (await call('GET', '/api/admin/orders')).status === 401);
  check('token falso â†’ 401', (await call('GET', '/api/admin/orders', { token: 'a.b.c' })).status === 401);
  check('contraseÃ±a mala â†’ 401', (await call('POST', '/api/auth/login', { body: { email, password: 'incorrecta-123456' } })).status === 401);
  const login = await call('POST', '/api/auth/login', { body: { email, password } });
  check('login â†’ 200 + token', login.status === 200 && !!login.data.accessToken);
  const token = login.data.accessToken;
  check('me', (await call('GET', '/api/auth/me', { token })).data?.email === email);

  const orders = await call('GET', '/api/admin/orders', { token });
  check('lista pedidos', orders.status === 200 && Array.isArray(orders.data), `(${orders.data?.length})`);
  const o = orders.data[0];
  if (o) {
    check('fecha como texto y km numÃ©rico', /^\d{4}-\d{2}-\d{2}$/.test(o.delivery_date) && typeof o.km === 'number' && Array.isArray(o.order_items), `(${o.delivery_date}, ${o.km})`);
    const before = o.payment_status;
    const p1 = await call('PATCH', `/api/admin/orders/${o.id}`, { token, body: { payment_status: before === 'paid' ? 'pending' : 'paid' } });
    check('PATCH pedido', p1.status === 200 && p1.data.payment_status !== before);
    await call('PATCH', `/api/admin/orders/${o.id}`, { token, body: { payment_status: before } });
    check('estado invÃ¡lido â†’ 400', (await call('PATCH', `/api/admin/orders/${o.id}`, { token, body: { status: 'volando' } })).status === 400);
  }

  const products = await call('GET', '/api/admin/products', { token });
  check('lista productos', products.status === 200 && products.data.length > 0, `(${products.data?.length})`);
  const p = products.data[0];
  check('PATCH precio igual', (await call('PATCH', `/api/admin/products/${p.id}`, { token, body: { price: p.price } })).status === 200);
  check('precio negativo â†’ 400', (await call('PATCH', `/api/admin/products/${p.id}`, { token, body: { price: -5 } })).status === 400);
  const put = await call('PUT', '/api/admin/products/prueba-e2e', { token, body: { name: 'Prueba', price: 1000, category: 'other' } });
  check('PUT crea producto', put.status === 200 && put.data.id === 'prueba-e2e');
  check('historial de precios', (await call('GET', '/api/admin/products/prueba-e2e/price-history', { token })).data?.length >= 1);
  await db.query("delete from public.products where id = 'prueba-e2e'");

  const settings = await call('GET', '/api/admin/settings', { token });
  check('lee ajustes', settings.status === 200 && !!settings.data.schedule);
  check('guarda ajuste (mismo valor)', (await call('PUT', '/api/admin/settings/schedule', { token, body: { value: settings.data.schedule } })).status === 200);
  check('clave desconocida â†’ 404', (await call('PUT', '/api/admin/settings/hack', { token, body: { value: {} } })).status === 404);
  const savedRoutes = (await db.query("select value from public.settings where key = 'routes'")).rows[0];
  const r1 = await call('PUT', '/api/admin/settings/routes', { token, body: { value: [] } });
  check('routes como arreglo', r1.status === 200 && Array.isArray(r1.data.value));
  // put back whatever routes were configured before the test
  if (savedRoutes) await db.query("update public.settings set value = $1::jsonb where key = 'routes'", [JSON.stringify(savedRoutes.value)]);
  else await db.query("delete from public.settings where key = 'routes'");

  // Failed delivery and reschedule, on a throwaway order
  const { rows: [temp] } = await db.query(`
    insert into public.orders (customer_name, customer_phone, address, neighborhood, lat, lng, km, delivery_date, payment_method, status)
    values ('Prueba E2E', '3000000000', 'Calle 1', 'Centro', 6.35, -75.5, 5, current_date, 'cash_on_delivery', 'out_for_delivery') returning id, token`);
  try {
    const patch = (body) => call('PATCH', `/api/admin/orders/${temp.id}`, { token, body });
    check('motivo inválido → 400', (await patch({ status: 'not_delivered', failure_reason: 'x' })).status === 400);
    const failed = await patch({ status: 'not_delivered', failure_reason: 'not_home' });
    check('no entregado cuenta el intento', failed.data?.status === 'not_delivered' && failed.data.delivery_attempts === 1);
    check('repetirlo no suma otro intento', (await patch({ status: 'not_delivered' })).data?.delivery_attempts === 1);
    check('fecha pasada → 400', (await patch({ delivery_date: '2020-01-01' })).status === 400);
    check('fecha inexistente → 400', (await patch({ delivery_date: '2099-02-31' })).status === 400);
    const moved = await patch({ status: 'confirmed', delivery_date: '2099-03-01', route_position: null });
    check('reprograma', moved.data?.delivery_date === '2099-03-01' && moved.data.status === 'confirmed' && moved.data.delivery_attempts === 1);
    const tracked = await call('GET', `/api/orders/${temp.token}/status`);
    check('seguimiento informa el intento', tracked.data?.attempts === 1 && tracked.data.failureReason === 'not_home');
  } finally {
    await db.query('delete from public.orders where id = $1', [temp.id]);
  }
} finally {
  await db.query('delete from public.admin_users where email = $1', [email]);
  await db.end();
  srv.kill();
}
console.log(fails ? `\n${fails} FAILED` : '\nAll admin checks passed (test admin removed).');


