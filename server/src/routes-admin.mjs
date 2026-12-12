// Admin API: everything the panel does. Every route needs the admin token (Authorization: Bearer ...).
//   GET   /api/admin/orders                         last 500 orders with their items
//   PATCH /api/admin/orders/:id                     { status?, payment_status?, route_position?, failure_reason?, delivery_date? }
//   GET   /api/admin/products                       all products (also inactive)
//   PUT   /api/admin/products/:id                   create or replace a product
//   PATCH /api/admin/products/:id                   { price?, active?, featured? }
//   GET   /api/admin/products/:id/price-history
//   PATCH /api/admin/product-groups/:group/price    { price } for every flavor of a variant group
//   GET   /api/admin/offers                         offers with the units sold
//   PUT   /api/admin/offers/:id                     create or replace an offer (id "offer-...")
//   GET   /api/admin/telegram                       phones that receive the order messages
//   POST  /api/admin/telegram/links                 { name } -> one-time link to add a phone
//   DELETE /api/admin/telegram/recipients/:id
//   GET   /api/admin/settings
//   PUT   /api/admin/settings/:key                  { value }
import { requireAdmin } from './auth.mjs';
import { query } from './db.mjs';
import { HttpError, readJson } from './http.mjs';
import { createLink, telegramStatus } from './telegram.mjs';

const ORDER_STATUS = ['received', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'not_delivered', 'cancelled'];
const FAILURE_REASONS = ['not_home', 'wrong_address', 'no_answer', 'other'];
const PAYMENT_STATUS = ['pending', 'under_review', 'paid', 'rejected'];
const SETTING_KEYS = ['business', 'schedule', 'shipping', 'payments', 'routes'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT_ID = /^[a-z0-9-]+$/;

const PRODUCT_COLUMNS = ['id', 'name', 'detail', 'price', 'category', 'image_url', 'active', 'featured', 'sort',
  'variant_group', 'variant_label', 'description', 'nutrition', 'long_description', 'ideal_for', 'storage'];

const text = (v, max, { required = false } = {}) => {
  if (v == null || v === '') { if (required) throw new HttpError(400, 'INVALID_DATA'); return null; }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'INVALID_DATA');
  return v;
};
const integer = (v, { min = 0, max = 100_000_000 } = {}) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, 'INVALID_DATA');
  return v;
};
const bool = (v) => { if (typeof v !== 'boolean') throw new HttpError(400, 'INVALID_DATA'); return v; };
/** A real calendar date (YYYY-MM-DD), today or later in Colombia: a delivery cannot be moved to the past. */
const futureDate = (v) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const real = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
    && new Date(v).toISOString().startsWith(v); // rejects 2026-02-31
  if (!real || v < today) throw new HttpError(400, 'INVALID_DATA');
  return v;
};

function parseProduct(id, body) {
  if (!PRODUCT_ID.test(id)) throw new HttpError(400, 'INVALID_DATA');
  return {
    id,
    name: text(body.name, 120, { required: true }),
    detail: text(body.detail, 200) ?? '',
    price: integer(body.price),
    category: text(body.category, 40) ?? 'other',
    image_url: text(body.image_url, 500),
    active: body.active === undefined ? true : bool(body.active),
    featured: body.featured === undefined ? false : bool(body.featured),
    sort: body.sort === undefined ? 0 : integer(body.sort, { min: -100_000, max: 100_000 }),
    variant_group: text(body.variant_group, 80),
    variant_label: text(body.variant_label, 60),
    description: text(body.description, 2000),
    nutrition: text(body.nutrition, 2000),
    long_description: text(body.long_description, 4000),
    ideal_for: text(body.ideal_for, 2000),
    storage: text(body.storage, 2000),
  };
}

const OFFER_ID = /^offer-[a-z0-9-]{1,60}$/;
const OFFER_COLUMNS = ['id', 'name', 'detail', 'description', 'price', 'compare_at_price', 'image_url', 'active', 'sort', 'category',
  'offer_starts_at', 'offer_ends_at', 'offer_stock', 'offer_max_per_order', 'offer_deliver_by'];

/** A moment with its time zone, e.g. 2026-12-16T00:00:00-05:00. */
const moment = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new HttpError(400, 'INVALID_DATA');
  }
  return v;
};
const optional = (v, parse) => (v == null || v === '' ? null : parse(v));

function parseOffer(id, body) {
  if (!OFFER_ID.test(id)) throw new HttpError(400, 'INVALID_DATA');
  const starts = moment(body.offer_starts_at);
  const ends = moment(body.offer_ends_at);
  if (Date.parse(ends) <= Date.parse(starts)) throw new HttpError(400, 'INVALID_DATA');
  return {
    id,
    name: text(body.name, 120, { required: true }),
    detail: text(body.detail, 200) ?? '',
    description: text(body.description, 500),
    price: integer(body.price),
    compare_at_price: optional(body.compare_at_price, (v) => integer(v, { min: 1 })),
    image_url: text(body.image_url, 500),
    active: body.active === undefined ? true : bool(body.active),
    sort: body.sort === undefined ? 0 : integer(body.sort, { min: -100_000, max: 100_000 }),
    category: 'offer',
    offer_starts_at: starts,
    offer_ends_at: ends,
    offer_stock: optional(body.offer_stock, (v) => integer(v, { min: 1, max: 100_000 })),
    offer_max_per_order: optional(body.offer_max_per_order, (v) => integer(v, { min: 1, max: 20 })),
    offer_deliver_by: optional(body.offer_deliver_by, (v) => {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || !new Date(v).toISOString().startsWith(v)) throw new HttpError(400, 'INVALID_DATA');
      return v;
    }),
  };
}

const orderWithItems = `
  select o.*, coalesce((select json_agg(i order by i.id) from public.order_items i where i.order_id = o.id), '[]'::json) as order_items
    from public.orders o`;

export const adminRoutes = [
  ['GET', '/api/admin/orders', requireAdmin(async () => {
    const { rows } = await query(`${orderWithItems} order by o.delivery_date desc, o.created_at desc limit 500`);
    return { status: 200, body: rows };
  })],

  ['PATCH', '/api/admin/orders/:id', requireAdmin(async ({ req, params }) => {
    if (!UUID.test(params.id)) throw new HttpError(404, 'NOT_FOUND');
    const body = await readJson(req);
    const sets = [];
    const values = [];
    const set = (column, value) => { values.push(value); sets.push(`${column} = $${values.length}`); };
    if ('status' in body) { if (!ORDER_STATUS.includes(body.status)) throw new HttpError(400, 'INVALID_DATA'); set('status', body.status); }
    if ('payment_status' in body) { if (!PAYMENT_STATUS.includes(body.payment_status)) throw new HttpError(400, 'INVALID_DATA'); set('payment_status', body.payment_status); }
    if ('route_position' in body) { set('route_position', body.route_position === null ? null : integer(body.route_position, { min: 1, max: 10_000 })); }
    if ('failure_reason' in body) { if (!FAILURE_REASONS.includes(body.failure_reason)) throw new HttpError(400, 'INVALID_DATA'); set('failure_reason', body.failure_reason); }
    if ('delivery_date' in body) set('delivery_date', futureDate(body.delivery_date));
    if (!sets.length) throw new HttpError(400, 'INVALID_DATA');
    values.push(params.id);
    const { rows } = await query(`update public.orders set ${sets.join(', ')} where id = $${values.length} returning *`, values);
    if (!rows[0]) throw new HttpError(404, 'NOT_FOUND');
    return { status: 200, body: rows[0] };
  })],

  ['GET', '/api/admin/products', requireAdmin(async () => {
    const { rows } = await query('select * from public.products order by sort asc, created_at asc');
    return { status: 200, body: rows };
  })],

  ['PUT', '/api/admin/products/:id', requireAdmin(async ({ req, params }) => {
    const product = parseProduct(params.id, await readJson(req));
    const list = PRODUCT_COLUMNS.join(', ');
    const marks = PRODUCT_COLUMNS.map((_, i) => `$${i + 1}`).join(', ');
    const updates = PRODUCT_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
    const { rows } = await query(
      `insert into public.products (${list}) values (${marks}) on conflict (id) do update set ${updates} returning *`,
      PRODUCT_COLUMNS.map((c) => product[c]),
    );
    return { status: 200, body: rows[0] };
  })],

  ['PATCH', '/api/admin/products/:id', requireAdmin(async ({ req, params }) => {
    const body = await readJson(req);
    const sets = [];
    const values = [];
    const set = (column, value) => { values.push(value); sets.push(`${column} = $${values.length}`); };
    if ('price' in body) set('price', integer(body.price));
    if ('active' in body) set('active', bool(body.active));
    if ('featured' in body) set('featured', bool(body.featured));
    if (!sets.length) throw new HttpError(400, 'INVALID_DATA');
    values.push(params.id);
    const { rows } = await query(`update public.products set ${sets.join(', ')} where id = $${values.length} returning *`, values);
    if (!rows[0]) throw new HttpError(404, 'NOT_FOUND');
    return { status: 200, body: rows[0] };
  })],

  ['GET', '/api/admin/products/:id/price-history', requireAdmin(async ({ params }) => {
    const { rows } = await query(
      'select old_price, new_price, changed_at from public.price_history where product_id = $1 order by changed_at desc limit 6', [params.id]);
    return { status: 200, body: rows };
  })],

  ['PATCH', '/api/admin/product-groups/:group/price', requireAdmin(async ({ req, params }) => {
    const { price } = await readJson(req);
    const { rows } = await query('update public.products set price = $1 where variant_group = $2 returning *', [integer(price), decodeURIComponent(params.group)]);
    return { status: 200, body: rows };
  })],

  ['GET', '/api/admin/offers', requireAdmin(async () => {
    const { rows } = await query(`select *, public.offer_units_sold(id) as offer_sold from public.products
                                   where offer_ends_at is not null order by offer_ends_at desc`);
    return { status: 200, body: rows };
  })],

  ['PUT', '/api/admin/offers/:id', requireAdmin(async ({ req, params }) => {
    const offer = parseOffer(params.id, await readJson(req));
    const list = OFFER_COLUMNS.join(', ');
    const marks = OFFER_COLUMNS.map((_, i) => `$${i + 1}`).join(', ');
    const updates = OFFER_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
    const { rows } = await query(
      `insert into public.products (${list}) values (${marks}) on conflict (id) do update set ${updates} returning *`,
      OFFER_COLUMNS.map((c) => offer[c]),
    );
    return { status: 200, body: rows[0] };
  })],

  ['GET', '/api/admin/telegram', requireAdmin(async () => ({ status: 200, body: await telegramStatus() }))],

  ['POST', '/api/admin/telegram/links', requireAdmin(async ({ req }) => {
    const { name } = await readJson(req);
    return { status: 201, body: await createLink(text(typeof name === 'string' ? name.trim() : name, 40, { required: true })) };
  })],

  ['DELETE', '/api/admin/telegram/recipients/:id', requireAdmin(async ({ params }) => {
    if (!/^\d{1,9}$/.test(params.id)) throw new HttpError(404, 'NOT_FOUND');
    const { rowCount } = await query('delete from public.telegram_recipients where id = $1', [params.id]);
    if (!rowCount) throw new HttpError(404, 'NOT_FOUND');
    return { status: 200, body: { ok: true } };
  })],

  ['GET', '/api/admin/settings', requireAdmin(async () => {
    const { rows } = await query('select key, value from public.settings');
    return { status: 200, body: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  })],

  ['PUT', '/api/admin/settings/:key', requireAdmin(async ({ req, params }) => {
    if (!SETTING_KEYS.includes(params.key)) throw new HttpError(404, 'NOT_FOUND');
    const { value } = await readJson(req);
    if (value === null || typeof value !== 'object') throw new HttpError(400, 'INVALID_DATA'); // an object, or an array (routes)
    const { rows } = await query(
      `insert into public.settings (key, value, updated_at) values ($1, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now() returning key, value`,
      [params.key, JSON.stringify(value)]);
    return { status: 200, body: rows[0] };
  })],
];
