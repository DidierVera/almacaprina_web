// Telegram: the new-order message (with the proof and the pay/reject buttons) and the handling of those buttons.
// Environment (server/.env): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, SITE_URL.
// Without a token or chat id the notifications are skipped (the order is never blocked by them).
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { query } from './db.mjs';
import { MIME_BY_EXT, resolveFile } from './files.mjs';

const env = (name) => process.env[name] ?? '';
const API = () => (env('TELEGRAM_API_BASE') || 'https://api.telegram.org').replace(/\/$/, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n) => '$' + Math.round(n).toLocaleString('es-CO');
const METHODS = { transfer: 'Transferencia (comprobante adjunto)', cash_on_delivery: 'Contra entrega', online: 'Pago en línea' };

export const telegramConfigured = () => Boolean(env('TELEGRAM_BOT_TOKEN') && env('TELEGRAM_CHAT_ID'));

async function call(method, body) {
  const res = await fetch(`${API()}/bot${env('TELEGRAM_BOT_TOKEN')}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Telegram ${method} failed: ${res.status} ${await res.text()}`);
}

/** Sends a file (the proof) as a multipart upload, with the pay/reject buttons under it. */
async function callWithFile(method, field, file, fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  form.append(field, new Blob([file.bytes], { type: file.mime }), file.name);
  const res = await fetch(`${API()}/bot${env('TELEGRAM_BOT_TOKEN')}/${method}`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Telegram ${method} failed: ${res.status} ${await res.text()}`);
}

/** The message for a new order, plus the proof when the customer paid by transfer. Never throws. */
export async function notifyNewOrder(orderNumber) {
  if (!telegramConfigured()) { console.log(`Telegram not configured: no notification for ${orderNumber}.`); return; }
  try {
    const { rows } = await query(
      `select o.*, coalesce((select json_agg(i order by i.id) from public.order_items i where i.order_id = o.id), '[]'::json) as items
         from public.orders o where o.number = $1`, [orderNumber]);
    const order = rows[0];
    if (!order) return;

    const lines = order.items.map((i) => `${i.qty} × ${esc(i.name)}`).join('\n');
    const text = [
      `🛒 <b>Nuevo pedido ${esc(order.number)}</b>`,
      `${esc(order.customer_name)} · ${esc(order.customer_phone)}`,
      `${esc(order.address)}, ${esc(order.neighborhood)}${order.city ? `, ${esc(order.city)}` : ''}`,
      order.notes ? `📝 ${esc(order.notes)}` : '',
      '',
      lines,
      '',
      `Envío: ${money(order.shipping_fee)} (${order.km} km${order.hub ? ` desde ${esc(order.hub)}` : ''})`,
      `<b>Total: ${money(order.total)}</b>`,
      `Pago: ${METHODS[order.payment_method] ?? order.payment_method}`,
      `Entrega: ${esc(order.delivery_date)}`,
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');

    const site = env('SITE_URL').replace(/\/$/, '');
    const links = [
      ...(site ? [{ text: 'Abrir en el panel', url: `${site}/admin/` }] : []),
      { text: 'Ver en mapa', url: `https://www.google.com/maps?q=${order.lat},${order.lng}` },
      { text: 'WhatsApp', url: `https://wa.me/${order.customer_phone.replace(/\D/g, '').replace(/^(\d{10})$/, '57$1')}` },
    ];
    const payButtons = order.payment_method === 'transfer'
      ? [{ text: '✅ Confirmar pago', callback_data: `pay:${order.id}` }, { text: '❌ Rechazar', callback_data: `reject:${order.id}` }]
      : null;

    let proof = null;
    const full = order.proof_path && resolveFile('proofs', order.proof_path);
    if (full) {
      const ext = extname(full).slice(1).toLowerCase();
      proof = { bytes: await readFile(full).catch(() => null), mime: MIME_BY_EXT[ext] ?? 'application/octet-stream', name: `${order.number}.${ext}`, ext };
      if (!proof.bytes) proof = null;
    }

    // The pay buttons sit under the proof, so you look at it and decide right there; without a proof they go under the message.
    const chat_id = env('TELEGRAM_CHAT_ID');
    await call('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup: { inline_keyboard: [links, ...(payButtons && !proof ? [payButtons] : [])] } });
    if (proof) {
      const isImage = proof.mime.startsWith('image/') && proof.ext !== 'heic'; // Telegram shows jpg/png/webp as photos; the rest as documents
      await callWithFile(isImage ? 'sendPhoto' : 'sendDocument', isImage ? 'photo' : 'document', proof, {
        chat_id, caption: `Comprobante ${order.number}`, ...(payButtons ? { reply_markup: { inline_keyboard: [payButtons] } } : {}),
      });
    }
  } catch (err) {
    console.error(`Telegram notification for ${orderNumber} failed:`, err.message);
  }
}

/** Handles one Telegram update (a button press on an order message). Always resolves: Telegram must get a 200. */
export async function handleUpdate(update) {
  const cb = update?.callback_query;
  if (!cb) return;
  const answer = (text) => call('answerCallbackQuery', { callback_query_id: cb.id, text, show_alert: false }).catch((e) => console.error(e.message));

  const chatId = String(cb.message?.chat?.id ?? '');
  if (chatId !== env('TELEGRAM_CHAT_ID')) { await answer('No autorizado.'); return; }

  const [action, orderId] = String(cb.data ?? '').split(':');
  if (!['pay', 'reject'].includes(action) || !UUID.test(orderId ?? '')) { await answer('Botón no válido.'); return; }

  const { rows } = await query('select id, number, status, payment_method, payment_status from public.orders where id = $1', [orderId]);
  const order = rows[0];
  if (!order) { await answer('No encontré ese pedido.'); return; }
  if (order.status === 'cancelled') { await answer(`${order.number} está cancelado.`); return; }

  const target = action === 'pay' ? 'paid' : 'rejected';
  if (order.payment_status === target) { await answer('Ya estaba así.'); return; }
  if (!['under_review', 'pending'].includes(order.payment_status)) {
    await answer('Este pago ya fue resuelto. Cámbialo desde el panel.'); // never silently reverse a decision already made
    return;
  }

  const updated = await query(
    `update public.orders
        set payment_status = $1, status = case when $2 and status = 'received' then 'confirmed' else status end
      where id = $3 and payment_status = $4 returning id`, // the last condition guards against a double press
    [target, action === 'pay', order.id, order.payment_status]);
  if (!updated.rowCount) { await answer('No pude actualizar el pedido. Inténtalo desde el panel.'); return; }

  const who = cb.from?.first_name ?? 'alguien';
  const label = action === 'pay' ? `✅ Pago confirmado por ${who}` : `❌ Comprobante rechazado por ${who}`;
  await answer(action === 'pay' ? `Pago de ${order.number} confirmado.` : `Comprobante de ${order.number} rechazado.`);
  const original = String(cb.message?.caption ?? cb.message?.text ?? '');
  const isCaption = cb.message?.caption !== undefined;
  await call(isCaption ? 'editMessageCaption' : 'editMessageText', {
    chat_id: chatId, message_id: cb.message.message_id, [isCaption ? 'caption' : 'text']: `${original}\n\n${label}`,
  }).catch((e) => console.error(e.message));
}
