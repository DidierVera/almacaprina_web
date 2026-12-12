// Public API: what the shop pages use. Nothing here needs a login.
//   GET  /api/health
//   GET  /api/products               active products
//   GET  /api/config                 public settings { business, schedule, shipping, routes, payments }
//   GET  /api/top-products?limit=4   "most ordered" (units sold in the last 90 days)
//   POST /api/orders                 create an order (the database recomputes prices, route, fee and date)
//   GET  /api/orders/:token/status   tracking by the unguessable token
import { query } from './db.mjs';
import { clientIp, HttpError, rateLimiter, readJson } from './http.mjs';
import { notifyNewOrder } from './telegram.mjs';

const PRODUCT_COLUMNS = `id, name, detail, price, category, image_url as image, featured, sort, variant_group, variant_label,
                         description, nutrition, long_description, ideal_for, storage,
                         compare_at_price, offer_ends_at, offer_max_per_order, offer_deliver_by,
                         offer_stock - public.offer_units_sold(id) as offer_remaining`;
// Offers show only inside their time window and while units remain
const ON_SALE = `active
  and (offer_ends_at is null or (now() >= offer_starts_at and now() < offer_ends_at))
  and (offer_stock is null or offer_stock > public.offer_units_sold(id))`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const orderLimit = rateLimiter(20, 60 * 60 * 1000); // 20 orders per hour per IP (create_order also limits per phone)

export const publicRoutes = [
  ['GET', '/api/health', async () => {
    await query('select 1');
    return { status: 200, body: { ok: true } };
  }],

  ['GET', '/api/products', async () => {
    const { rows } = await query(`select ${PRODUCT_COLUMNS} from public.products where ${ON_SALE} order by sort asc, name asc`);
    return { status: 200, body: rows };
  }],

  ['GET', '/api/config', async () => {
    const { rows } = await query('select key, value from public.settings');
    return { status: 200, body: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  }],

  ['GET', '/api/top-products', async ({ url }) => {
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') ?? '4', 10) || 4, 1), 20);
    const { rows } = await query('select product_id, units::int as units from public.top_products($1)', [limit]);
    return { status: 200, body: rows };
  }],

  ['POST', '/api/orders', async ({ req }) => {
    orderLimit(clientIp(req));
    const payload = await readJson(req);
    // create_order raises English error codes (EMPTY_ORDER, OUT_OF_COVERAGE, INVALID_DELIVERY_DATE...): they reach the front end as is.
    const { rows } = await query('select public.create_order($1::jsonb) as result', [JSON.stringify(payload)]);
    notifyNewOrder(rows[0].result.number); // in the background: a Telegram failure never fails the order
    return { status: 201, body: rows[0].result };
  }],

  ['GET', '/api/orders/:token/status', async ({ params }) => {
    if (!UUID.test(params.token)) throw new HttpError(404, 'NOT_FOUND');
    const { rows } = await query('select public.get_order_status($1::uuid) as status', [params.token]);
    if (!rows[0].status) throw new HttpError(404, 'NOT_FOUND');
    return { status: 200, body: rows[0].status };
  }],
];
