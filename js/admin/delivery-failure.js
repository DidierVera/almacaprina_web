// "Not delivered" and "reschedule" panel, shared by the orders and route views.
import { upcomingDeliveryDates, routeSchedule } from '../delivery.js';
import { bogotaNow, formatLong } from '../format.js';
import { routesOf } from '../shipping.js';
import { getSettings, updateOrder } from './api.js';
import { FAILURE_REASON } from './labels.js';
import { guarded, h, toast, whatsappLink } from './ui.js';

const SUGGESTED = 4;

/** Next delivery days of the route(s) that start where this order was quoted from; the general calendar otherwise. */
function suggestedDates(order, settings) {
  const routes = routesOf(settings).filter((r) => r.hub.label === order.hub);
  const schedules = routes.length ? routes.map((r) => routeSchedule(r, settings.schedule)) : [settings.schedule];
  // Only days after the one that failed (more are asked for because some may be discarded)
  const dates = schedules.flatMap((s) => upcomingDeliveryDates(s, SUGGESTED * 3)).filter((d) => d > order.delivery_date);
  return [...new Set(dates)].sort().slice(0, SUGGESTED);
}

/** WhatsApp link with a ready-to-send message about a failed or rescheduled delivery. */
export function failureMessageLink(order, trackingUrl) {
  const name = order.customer_name.split(' ')[0];
  const reason = FAILURE_REASON[order.failure_reason]?.customer;
  const text = order.status === 'not_delivered'
    ? `Hola ${name}, te escribimos de Alma Caprina. No pudimos entregar tu pedido ${order.number}${reason ? ` ${reason}` : ''}. ¿Qué día te queda mejor para recibirlo?`
    : `Hola ${name}, te escribimos de Alma Caprina. Reprogramamos la entrega de tu pedido ${order.number} para el ${formatLong(order.delivery_date).toLowerCase()}. Puedes ver su estado aquí: ${trackingUrl}`;
  return `${whatsappLink(order.customer_phone)}?text=${encodeURIComponent(text)}`;
}

/**
 * Opens the panel for `order`. If the order is already "not delivered" it only asks for the new date.
 * `onChange()` runs after every saved change; `order` is updated in place.
 */
export async function openDeliveryFailure(order, onChange) {
  const settings = await guarded(getSettings, 'No pudimos cargar el calendario de entregas.');
  if (!settings) return;
  const failed = order.status === 'not_delivered';
  const today = bogotaNow().iso;
  const dates = suggestedDates(order, settings);

  const reason = h('select', { id: 'failureReason' },
    Object.entries(FAILURE_REASON).map(([value, r]) => h('option', { value }, r.label)));
  const otherDate = h('input', { type: 'date', min: today, 'aria-label': 'Otra fecha', onInput: () => { radio('other').checked = true; } });
  const option = (value, ...label) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'newDate', value }), ...label);
  const options = h('fieldset', { class: 'choices' },
    h('legend', {}, 'Nueva fecha de entrega'),
    dates.map((d) => option(d, h('span', {}, formatLong(d)))),
    option('other', h('span', {}, 'Otra fecha'), otherDate),
    !failed && option('later', h('span', {}, 'Decidir después (queda en "Por reprogramar")')));
  const radio = (value) => options.querySelector(`input[value="${value}"]`);
  (radio(dates[0]) ?? radio('other')).checked = true;

  const submit = h('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, failed ? 'Reprogramar' : 'Guardar');
  const dialog = h('dialog', { class: 'drawer', 'aria-label': failed ? 'Reprogramar entrega' : 'Pedido no entregado' });

  const save = async (patch) => {
    const row = await guarded(() => updateOrder(order.id, patch));
    if (!row) return false;
    Object.assign(order, row); // the response has the columns only, order_items stays as loaded
    onChange();
    return true;
  };

  const form = h('form', { class: 'drawer__inner', onSubmit: async (e) => {
    e.preventDefault();
    const choice = new FormData(form).get('newDate');
    const date = choice === 'other' ? otherDate.value : choice === 'later' ? null : choice;
    if (choice === 'other' && (!date || date < today)) { toast('Elige una fecha de hoy en adelante.', { error: true }); return; }
    submit.disabled = true;
    // Two saves on purpose: marking "not delivered" counts the attempt, then the order gets its new date.
    let ok = order.status === 'not_delivered' || await save({ status: 'not_delivered', failure_reason: reason.value });
    if (ok && date) {
      const unpaidTransfer = order.payment_method === 'transfer' && order.payment_status !== 'paid';
      ok = await save({ status: unpaidTransfer ? 'received' : 'confirmed', delivery_date: date, route_position: null });
    }
    submit.disabled = false;
    if (!ok) return;
    dialog.close();
    toast(date ? `#${order.number} reprogramado: ${formatLong(date).toLowerCase()}` : `#${order.number} marcado como no entregado`);
  } },
    h('div', { class: 'drawer__head' }, h('h2', {}, failed ? 'Reprogramar entrega' : 'No se pudo entregar'),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => dialog.close() }, 'Cerrar')),
    h('p', {}, h('strong', {}, `#${order.number}`), ` · ${order.customer_name}`),
    !failed && h('div', { class: 'field' }, h('label', { htmlFor: 'failureReason' }, '¿Qué pasó?'), reason),
    options,
    h('p', { class: 'hint' }, 'Después puedes avisar al cliente por WhatsApp desde el detalle del pedido.'),
    h('div', { class: 'drawer__foot' }, submit));

  dialog.append(form);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
