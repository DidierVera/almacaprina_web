// Admin data access (own backend or Supabase, see ../backend-config.js). Every call carries the
// signed-in admin's token (see auth.js); the server decides what is allowed.
import { api } from '../api-client.js';
import { OWN_API } from '../backend-config.js';
import { DEFAULT_CONFIG } from '../data/defaults.js';
import { publicUrl, rpc, select, signedUrl, update, uploadFile, upsert } from '../supabase.js';

const admin = (path, options = {}) => api(path, { ...options, auth: true });
const enc = encodeURIComponent;

/* ---------- orders ---------- */
export const listOrders = () => (OWN_API
  ? admin('/api/admin/orders')
  : select('orders', 'select=*,order_items(*)&order=delivery_date.desc,created_at.desc&limit=500'));

export const updateOrder = async (id, patch) => (OWN_API
  ? admin(`/api/admin/orders/${enc(id)}`, { method: 'PATCH', json: patch })
  : (await update('orders', `id=eq.${id}`, patch))[0]);

/** A short-lived link to see a payment proof. */
export const proofUrl = async (path) => (OWN_API
  ? (await admin(`/api/admin/proofs/sign?path=${enc(path)}`)).url
  : signedUrl('proofs', path));

/* ---------- products ---------- */
export const listProducts = () => (OWN_API
  ? admin('/api/admin/products')
  : select('products', 'select=*&order=sort.asc,created_at.asc'));

export const patchProduct = async (id, patch) => (OWN_API
  ? admin(`/api/admin/products/${enc(id)}`, { method: 'PATCH', json: patch })
  : (await update('products', `id=eq.${enc(id)}`, patch))[0]);

export const saveProduct = async (product) => (OWN_API
  ? admin(`/api/admin/products/${enc(product.id)}`, { method: 'PUT', json: product })
  : (await upsert('products', product, 'id'))[0]);

/** Sets the same price on every product of a variant group (e.g. all flavors of a yogurt). */
export const patchGroupPrice = (group, price) => (OWN_API
  ? admin(`/api/admin/product-groups/${enc(group)}/price`, { method: 'PATCH', json: { price } })
  : update('products', `variant_group=eq.${enc(group)}`, { price }));

export const priceHistory = (id) => (OWN_API
  ? admin(`/api/admin/products/${enc(id)}/price-history`)
  : select('price_history', `select=old_price,new_price,changed_at&product_id=eq.${enc(id)}&order=changed_at.desc&limit=6`));

/** Uploads a product photo and returns its public URL. */
export async function uploadProductImage(file) {
  if (OWN_API) return (await admin('/api/admin/product-images', { method: 'POST', file })).url;
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${crypto.randomUUID()}.${ext}`;
  await uploadFile('products', path, file);
  return publicUrl('products', path);
}

/* ---------- offers ---------- */
export async function listOffers() {
  if (OWN_API) return admin('/api/admin/offers');
  const rows = await select('products', 'select=*&offer_ends_at=not.is.null&order=offer_ends_at.desc');
  return Promise.all(rows.map(async (o) => ({ ...o, offer_sold: await rpc('offer_units_sold', { p_id: o.id }) })));
}
export const saveOffer = async (offer) => (OWN_API
  ? admin(`/api/admin/offers/${enc(offer.id)}`, { method: 'PUT', json: offer })
  : (await upsert('products', { ...offer, category: 'offer' }, 'id'))[0]);

/* ---------- Telegram phones (own backend only) ---------- */
export const getTelegram = () => admin('/api/admin/telegram');
export const createTelegramLink = (name) => admin('/api/admin/telegram/links', { method: 'POST', json: { name } });
export const removeTelegramRecipient = (id) => admin(`/api/admin/telegram/recipients/${enc(id)}`, { method: 'DELETE' });

/* ---------- settings ---------- */
export async function getSettings() {
  const settings = OWN_API
    ? await admin('/api/admin/settings')
    : Object.fromEntries((await select('settings', 'select=key,value')).map((r) => [r.key, r.value]));
  return { ...DEFAULT_CONFIG, ...settings };
}

export const saveSetting = (key, value) => (OWN_API
  ? admin(`/api/admin/settings/${enc(key)}`, { method: 'PUT', json: { value } })
  : upsert('settings', { key, value, updated_at: new Date().toISOString() }, 'key'));
