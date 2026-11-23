// Checks create_order() with routes per day against the local database.
// Everything runs inside a transaction that is rolled back: no data is left behind.
//   npm run db:smoke
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Missing DATABASE_URL (server/.env).'); process.exit(1); }

const db = new pg.Client({ connectionString: url });
await db.connect();

const iso = (d) => d.toISOString().slice(0, 10);
/** Next date (after today, Bogotá) that falls on `weekday` (0 = Sunday). */
function nextWeekday(weekday, minDaysAhead = 1) {
  const d = new Date(Date.now() - 5 * 3600_000);
  d.setUTCDate(d.getUTCDate() + minDaysAhead);
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

const hubs = [
  { label: 'La Estrella', lat: 6.1573, lng: -75.6435, surcharge: 0 },
  { label: 'Montebello', lat: 6.3269, lng: -75.5227, surcharge: 2000 },
  { label: 'Santa Bárbara', lat: 5.8736, lng: -75.5694, surcharge: 0 },
];
const day = { weeks: {}, blocked: [], extra: [] };
const routes = [
  { name: 'Valle de Aburrá', hub: 'La Estrella', maxKm: 25, defaultDays: [4], ...day },   // Thursday
  { name: 'Oriente', hub: 'Montebello', maxKm: 40, defaultDays: [2], ...day },            // Tuesday
  { name: 'Suroeste', hub: 'Santa Bárbara', maxKm: 30, defaultDays: [0], ...day },        // Sunday
];

const order = (lat, lng, date) => ({
  customer: { name: 'Prueba', phone: '3001234567', address: 'Calle 1 # 2-3', neighborhood: 'Centro', city: 'Test' },
  items: [{ id: 'fresh-cheese', qty: 1 }],
  delivery: { lat, lng, ...(date ? { date } : {}) },
  payment: { method: 'cash_on_delivery' },
  consent: { accepted: true, version: 'test' },
});

let failures = 0;
async function attempt(title, payload, expect) {
  await db.query('savepoint t');
  try {
    const { rows } = await db.query('select public.create_order($1::jsonb) as r', [JSON.stringify(payload)]);
    const o = rows[0].r;
    const hub = (await db.query('select hub from public.orders where number = $1', [o.number])).rows[0].hub;
    const ok = !expect.error && (!expect.hub || expect.hub === hub) && (!expect.date || expect.date === o.deliveryDate) && (!expect.fee || expect.fee === o.shippingFee);
    if (!ok) failures++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${title}: hub=${hub}, date=${o.deliveryDate}, fee=${o.shippingFee}, km=${o.km}`);
  } catch (err) {
    const ok = expect.error === err.message.split('\n')[0].replace(/^.*?: /, '').trim() || expect.error === err.message;
    if (!ok) failures++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${title}: error ${err.message}`);
  }
  await db.query('rollback to savepoint t');
}

try {
  await db.query('begin');
  await db.query(`update public.settings set value = jsonb_set(value, '{hubs}', $1::jsonb) where key = 'shipping'`, [JSON.stringify(hubs)]);
  await db.query(`update public.settings set value = jsonb_set(jsonb_set(value, '{cashOnDelivery,enabled}', 'true'), '{transfer,enabled}', 'true') where key = 'payments'`);
  await db.query(`update public.settings set value = value || '{"cutoffHour": null, "chooseWeeks": 3}'::jsonb where key = 'schedule'`);

  console.log('— Without routes (general calendar) —');
  await attempt('Estrella, sin fecha', order(6.17, -75.62), { hub: 'La Estrella' });

  await db.query(`insert into public.settings (key, value) values ('routes', $1::jsonb) on conflict (key) do update set value = excluded.value`, [JSON.stringify(routes)]);
  console.log('— With routes per day —');
  await attempt('Estrella → jueves', order(6.17, -75.62, nextWeekday(4)), { hub: 'La Estrella', date: nextWeekday(4) });
  await attempt('Estrella con martes (no es su día)', order(6.17, -75.62, nextWeekday(2)), { error: 'INVALID_DELIVERY_DATE' });
  await attempt('Montebello → martes (recargo $2.000)', order(6.33, -75.52, nextWeekday(2)), { hub: 'Montebello', date: nextWeekday(2) });
  await attempt('Santa Bárbara → domingo', order(5.88, -75.57, nextWeekday(0)), { hub: 'Santa Bárbara', date: nextWeekday(0) });
  await attempt('Sin fecha: primera de la ruta (Oriente)', order(6.33, -75.52), { hub: 'Montebello', date: nextWeekday(2) });
  await attempt('Fuera de todas las rutas', order(7.5, -75.0, nextWeekday(4)), { error: 'OUT_OF_COVERAGE' });
  await attempt('Fecha pasada de las semanas permitidas', order(6.17, -75.62, nextWeekday(4, 60)), { error: 'INVALID_DELIVERY_DATE' });
} finally {
  await db.query('rollback');
  await db.end();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed (nothing was saved).');
process.exitCode = failures ? 1 : 0;
