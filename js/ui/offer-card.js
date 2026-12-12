// Card of a time-limited offer: the flyer, the price, a countdown and the quantity stepper.
import { cart } from '../cart.js';
import { formatLong, money } from '../format.js';
import { productCard, syncCard } from './product-card.js';

export const isOffer = (product) => !!product.offer_ends_at;

const textEl = (tag, className, text) => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
};

/** Shows the flyer large, so its small print can be read on a phone. */
function showFlyer(src, alt) {
  const dialog = document.createElement('dialog');
  dialog.className = 'offer-viewer';
  dialog.setAttribute('aria-label', alt);
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  const close = textEl('button', 'btn btn--secondary', 'Cerrar');
  close.type = 'button';
  dialog.append(img, close);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

function remainingText(ms) {
  const s = Math.floor(ms / 1000);
  const days = Math.floor(s / 86_400);
  const two = (n) => String(n).padStart(2, '0');
  const clock = `${two(Math.floor(s / 3600) % 24)} h ${two(Math.floor(s / 60) % 60)} min ${two(s % 60)} s`;
  return days ? `Termina en ${days} ${days === 1 ? 'día' : 'días'} ${clock}` : `Termina en ${clock}`;
}

/** Same stepper and cart behavior as a normal product, plus the offer's own data. `onEnd` runs when time is up. */
export function offerCard(product, onEnd) {
  const limit = Math.min(cart.MAX_QTY, product.offer_max_per_order ?? cart.MAX_QTY, product.offer_remaining ?? cart.MAX_QTY);
  if (cart.qty(product.id) > limit) cart.set(product.id, limit);

  const li = productCard(product);
  li.classList.add('offer-card');
  li.dataset.max = String(limit);
  syncCard(li); // productCard() synced it before it had its own limit

  const img = li.querySelector('img');
  if (img) {
    img.alt = `Oferta: ${product.name}`;
    const zoom = document.createElement('button');
    zoom.type = 'button';
    zoom.className = 'offer-card__zoom';
    zoom.setAttribute('aria-label', `Ver en grande la imagen de ${product.name}`);
    img.replaceWith(zoom);
    zoom.append(img);
    zoom.addEventListener('click', () => showFlyer(product.image, img.alt));
  }

  const body = li.querySelector('.product-card__body');
  const countdown = textEl('p', 'offer-card__countdown', '');
  body.prepend(countdown);
  const row = body.querySelector('.product-card__row');
  if (product.compare_at_price) {
    const price = row.querySelector('.price');
    const group = document.createElement('span');
    price.replaceWith(group);
    group.append(textEl('s', 'price-before', money(product.compare_at_price)), ' ', price);
  }
  const notes = [
    product.description,
    product.offer_remaining != null && `Quedan ${product.offer_remaining}.`,
    product.offer_max_per_order && `Máximo ${product.offer_max_per_order} por pedido.`,
    product.offer_deliver_by && `Se entrega a más tardar el ${formatLong(product.offer_deliver_by).toLowerCase()}.`,
  ].filter(Boolean);
  for (const note of notes) row.before(textEl('p', 'product-card__detail', note));

  const end = Date.parse(product.offer_ends_at);
  let timer = null;
  const tick = () => {
    if (timer && !li.isConnected) { clearInterval(timer); return; } // the list was drawn again
    const left = end - Date.now();
    if (left > 0) { countdown.textContent = remainingText(left); return; }
    clearInterval(timer);
    cart.set(product.id, 0);
    li.remove();
    onEnd?.();
  };
  tick();
  timer = setInterval(tick, 1000);
  return li;
}
