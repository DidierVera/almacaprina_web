// Data layer (own backend or Supabase, see backend-config.js). Every function is async and returns plain objects,
// so the pages never know where the data comes from.
// Errors are English codes (see messages.js for the customer-facing text).
import { api } from './api-client.js';
import { OWN_API } from './backend-config.js';
import { DEFAULT_CONFIG } from './data/defaults.js';
import { rpc, select, uploadFile } from './supabase.js';

/** Memoizes a loader for the lifetime of the page; a failure is not cached. */
function memoize(load) {
  let cached = null;
  return () => {
    cached ??= load().catch((err) => { cached = null; throw err; });
    return cached;
  };
}

const PRODUCT_COLUMNS = 'id,name,detail,price,category,image_url,featured,sort,variant_group,variant_label';

export const getProducts = memoize(async () => {
  if (OWN_API) return api('/api/products');
  // The text columns are newer: if the database was not upgraded yet, the store still works with fewer columns.
  const query = (columns) => select('products', `select=${columns}&active=eq.true&order=sort.asc`);
  const TEXT = 'description,nutrition,long_description,ideal_for,storage';
  const OFFER = 'compare_at_price,offer_ends_at,offer_stock,offer_max_per_order,offer_deliver_by';
  const rows = await query(`${PRODUCT_COLUMNS},${TEXT},${OFFER}`)
    .catch(() => query(`${PRODUCT_COLUMNS},${TEXT}`))
    .catch(() => query(`${PRODUCT_COLUMNS},description,nutrition`))
    .catch(() => query(PRODUCT_COLUMNS));
  let remaining = new Map(); // units left of the offers that have a limit
  if (rows.some((p) => p.offer_stock != null)) {
    remaining = new Map((await rpc('offers_remaining').catch(() => [])).map((r) => [r.product_id, r.remaining]));
  }
  return rows
    .filter((p) => p.offer_stock == null || (remaining.get(p.id) ?? 0) > 0) // a sold-out offer is hidden
    .map(({ image_url: image, ...p }) => ({ ...p, image, ...(p.offer_stock != null ? { offer_remaining: remaining.get(p.id) } : {}) }));
});

export const getConfig = memoize(async () => {
  const settings = OWN_API
    ? await api('/api/config')
    : Object.fromEntries((await select('settings', 'select=key,value')).map((r) => [r.key, r.value]));
  return { ...DEFAULT_CONFIG, ...settings };
});

/** "Most ordered": units sold in the last 90 days; falls back to featured products when there is no history. */
export async function getTopProducts(limit = 4) {
  const [products, ranking] = await Promise.all([
    getProducts().then((list) => list.filter((p) => !p.offer_ends_at)), // offers have their own section
    (OWN_API ? api(`/api/top-products?limit=${limit}`) : rpc('top_products', { p_limit: limit }))
      .catch(() => []), // ranking is optional: never block the page
  ]);
  const unitsById = new Map(ranking.map((r) => [r.product_id, r.units]));
  const ranked = products
    .filter((p) => unitsById.has(p.id))
    .sort((a, b) => unitsById.get(b.id) - unitsById.get(a.id));
  const rest = products.filter((p) => !unitsById.has(p.id)).sort((a, b) => Number(b.featured) - Number(a.featured));
  return [...ranked, ...rest].slice(0, limit);
}

/**
 * Creates the order on the server. Prices, shipping fee and delivery date are recomputed there
 * (create_order in supabase/schema.sql): values sent by the browser are never trusted.
 * input = { items: [{id, qty}], customer, delivery: {km, lat, lng}, payment: {method, proof: File|null} }
 */
export async function createOrder(input) {
  const { method, proof } = input.payment;

  let proofPath = null;
  if (method === 'transfer' && proof) {
    try {
      if (OWN_API) {
        // The server names the file (and checks its real content).
        ({ path: proofPath } = await api(`/api/proofs?name=${encodeURIComponent(proof.name)}`, { method: 'POST', file: proof }));
      } else {
        const safeName = proof.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100) || 'proof';
        proofPath = `${crypto.randomUUID()}/${safeName}`;
        await uploadFile('proofs', proofPath, proof);
      }
    } catch (err) {
      throw new Error(err.message === 'TOO_MANY_REQUESTS' ? err.message : 'UPLOAD_FAILED');
    }
  }

  const payload = {
    customer: input.customer,
    items: input.items,
    delivery: input.delivery,
    payment: { method, proofPath },
    consent: input.consent, // { accepted, version }: the customer's authorization to process personal data
  };
  const result = OWN_API
    ? await api('/api/orders', { method: 'POST', json: payload })
    : await rpc('create_order', { payload });

  return {
    number: result.number,
    token: result.token,
    customer: input.customer,
    delivery: { ...input.delivery, date: result.deliveryDate, fee: result.shippingFee, km: result.km },
    subtotal: result.subtotal,
    total: result.total,
    payment: { method, status: result.paymentStatus },
  };
}

/** Public tracking by the order's private token; null when there is no such order. */
export async function getOrderStatus(token) {
  if (!OWN_API) return rpc('get_order_status', { p_token: token });
  try {
    return await api(`/api/orders/${encodeURIComponent(token)}/status`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
