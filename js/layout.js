// Shared header navigation and footer for the public pages (one source of truth, no build step).
import { getConfig } from './store.js';

const LINKS = [
  { id: 'products', href: 'products.html', label: 'Nuestros productos' },
  { id: 'about', href: 'about.html', label: 'Nosotros' },
  { id: 'contact', href: 'contact.html', label: 'Contacto' },
];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children);
  return node;
}

function logoLink() {
  const img = el('img', { src: 'images/logo.png', alt: 'Alma Caprina · Del campo a tu mesa', width: '76', height: '60' });
  return el('a', { class: 'brand brand--logo', href: './', 'aria-label': 'Alma Caprina, inicio' }, img);
}

/**
 * Fills `<nav id="siteNav">`; `page` is the id of the current page ('home' for the index).
 * The bar is moved to the top of <body> and stays fixed while scrolling; on phones the links hide behind a menu button.
 */
export function renderNav(page) {
  const nav = document.getElementById('siteNav');
  if (!nav) return;
  nav.className = 'topbar';
  nav.setAttribute('aria-label', 'Principal');
  document.body.prepend(nav);

  const links = el('div', { class: 'nav__links', id: 'navLinks' },
    ...LINKS.map((l) => el('a', { class: 'nav__link', href: l.href, 'aria-current': l.id === page ? 'page' : null }, l.label)));
  const burger = el('button', { class: 'nav__burger', type: 'button', 'aria-label': 'Abrir menú', 'aria-expanded': 'false', 'aria-controls': 'navLinks' },
    el('span', { 'aria-hidden': 'true' }), el('span', { 'aria-hidden': 'true' }), el('span', { 'aria-hidden': 'true' }));
  const setOpen = (open) => {
    nav.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  };
  burger.addEventListener('click', () => setOpen(!nav.classList.contains('is-open')));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { setOpen(false); burger.focus(); } });
  document.addEventListener('click', (e) => { if (!nav.contains(e.target)) setOpen(false); });
  links.addEventListener('click', () => setOpen(false)); // same-page links (#...) would otherwise leave it open

  nav.replaceChildren(el('div', { class: 'container topbar__inner' },
    logoLink(),
    el('a', { class: 'nav__link nav__link--cta', href: 'order.html' }, 'Haz tu pedido'),
    burger,
    links));
}

const ICONS = {
  whatsapp: '<path d="M12 3a9 9 0 0 0-7.7 13.6L3 21l4.5-1.2A9 9 0 1 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 7.8c-.6.6-.9 1.4-.5 2.5.8 2.2 2.6 4 4.9 4.9 1.1.4 1.9.1 2.5-.5l.3-.8-1.9-1.1-.9.7c-1-.4-2.1-1.4-2.5-2.5l.7-.9-1-1.9z" fill="currentColor"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor"/>',
  facebook: '<path d="M14 21v-7.5h2.6l.5-3H14V8.6c0-.9.3-1.6 1.7-1.6h1.5V4.3C16.9 4.2 16 4 15 4c-2.4 0-4 1.5-4 4.1v2.4H8.4v3H11V21h3z" fill="currentColor"/>',
};

function socialIcon(name, label, href) {
  const a = el('a', { class: 'footer__icon', href, target: '_blank', rel: 'noopener', 'aria-label': label, title: label });
  a.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`; // fixed markup, no data inside
  return a;
}

/** Fills `<footer id="siteFooter">` with the brand, the order button and the social links. */
export async function renderFooter() {
  const footer = document.getElementById('siteFooter');
  if (!footer) return;
  footer.className = 'footer';
  let business = {};
  try { ({ business } = await getConfig()); } catch { /* the footer still works without social links */ }
  const facebook = business.facebook === undefined ? 'almacaprina.co' : business.facebook; // empty = hidden
  const social = el('div', { class: 'footer__social' });
  if (business.whatsapp) social.append(socialIcon('whatsapp', 'WhatsApp', `https://wa.me/${business.whatsapp.replace(/\D/g, '')}`));
  if (business.instagram) social.append(socialIcon('instagram', 'Instagram', `https://www.instagram.com/${business.instagram}/`));
  if (facebook) social.append(socialIcon('facebook', 'Facebook', `https://www.facebook.com/${facebook}/`));
  footer.replaceChildren(el('div', { class: 'container footer__inner' },
    el('div', {}, el('p', { class: 'brand' }, 'Alma Caprina'), el('p', { class: 'footer__tag' }, 'Lácteos de cabra artesanales, hechos con amor en Montebello, Antioquia.')),
    el('a', { class: 'btn btn--primary', href: 'order.html' }, 'Haz tu pedido'),
    social,
    el('p', { class: 'footer__links' }, el('a', { href: 'privacy.html' }, 'Política de datos'))));
}

export function initLayout(page) {
  renderNav(page);
  return renderFooter();
}
