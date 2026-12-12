// Home page: "most ordered" and the upcoming delivery dates.
import { initCartBar } from './cart-bar.js';
import { routeSchedule, upcomingDeliveryDates } from './delivery.js';
import { addDays, formatLong, formatShort } from './format.js';
import { initLayout } from './layout.js';
import { routesOf } from './shipping.js';
import { getConfig, getProducts, getTopProducts } from './store.js';
import { isOffer, offerCard } from './ui/offer-card.js';
import { bindSteppers, productCard } from './ui/product-card.js';

const $ = (id) => document.getElementById(id);
initLayout('home');

let config;
let products;
let topProducts;
try {
  [config, products, topProducts] = await Promise.all([getConfig(), getProducts(), getTopProducts(4)]);
} catch (err) {
  $('when').textContent = 'No pudimos cargar la información. Inténtalo de nuevo en un momento.';
  throw err;
}

// Offers running right now
const offers = products.filter(isOffer);
if (offers.length) {
  const offerList = $('offer-list');
  const hideWhenEmpty = () => { $('offers').hidden = !offerList.children.length; };
  offerList.append(...offers.map((p) => offerCard(p, hideWhenEmpty)));
  bindSteppers(offerList);
  hideWhenEmpty();
}

// "Most ordered"
const topList = $('top-list');
topList.replaceChildren(...topProducts.map(productCard));
bindSteppers(topList);

// "When does it arrive?": computed from the real calendar the admin defines.
// An order placed up to the day before a delivery (and after the previous delivery) arrives on that delivery.
const when = $('when');
const row = (leftText, rightText) => {
  const el = document.createElement('div');
  el.className = 'when__row';
  const left = document.createElement('span');
  left.textContent = leftText;
  const right = document.createElement('span');
  right.className = 'when__day';
  right.textContent = rightText;
  el.append(left, right);
  return el;
};
const routes = routesOf(config);
if (routes.length) {
  // Routes per day: the next delivery of each route, soonest first.
  const next = routes
    .map((route) => ({ route, date: upcomingDeliveryDates(routeSchedule(route, config.schedule), 1)[0] }))
    .filter((x) => x.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  when.replaceChildren(...next.map(({ route, date }) => row(`${route.name} · desde ${route.hub.label}`, formatLong(date))));
  if (!next.length) when.textContent = 'Pronto publicaremos las próximas fechas de entrega.';
} else {
  const dates = upcomingDeliveryDates(config.schedule, 3);
  when.replaceChildren(...dates.map((date) => row(`Pides hasta el ${formatShort(addDays(date, -1)).toLowerCase()}`, formatLong(date))));
  if (!dates.length) when.textContent = 'Pronto publicaremos las próximas fechas de entrega.';
}

initCartBar(products);
