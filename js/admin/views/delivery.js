// Delivery calendar: default weekdays, per-week overrides, blocked dates (holidays) and extra dates.
// Optionally split into routes per day: each route has its own starting point, days and coverage.
import { routeSchedule, upcomingDeliveryDates } from '../../delivery.js';
import { addDays, bogotaNow, formatLong, formatShort, mondayOf } from '../../format.js';
import { hubsOf } from '../../shipping.js';
import { getSettings, saveSetting } from '../api.js';
import { WEEKDAYS } from '../labels.js';
import { guarded, h, toast } from '../ui.js';

const WEEKS_AHEAD = 8;
const EMPTY_SCHEDULE = { defaultDays: [2, 4, 6], weeks: {}, blocked: [], extra: [], cutoffHour: null, chooseWeeks: 3 };

const sortDays = (days) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)); // Monday first
const sameDays = (a, b) => sortDays(a).join() === sortDays(b).join();
const dayMonth = (iso) => formatShort(iso).split(' ').slice(1).join(' '); // "Sábado 14 nov" → "14 nov"
const dateOf = (monday, day) => addDays(monday, (day + 6) % 7);

export async function mount(container) {
  const today = bogotaNow().iso;
  const tomorrow = addDays(today, 1);
  const thisMonday = mondayOf(today);

  const settings = await getSettings();
  const hubs = hubsOf(settings.shipping);
  const defaultMaxKm = Number(settings.shipping.maxKm) || 40;

  let saved = { ...EMPTY_SCHEDULE, ...settings.schedule };
  let schedule = structuredClone(saved);
  let savedRoutes = Array.isArray(settings.routes) ? settings.routes : [];
  let routes = structuredClone(savedRoutes);
  let sel = 0;              // which route is being edited (only when there are routes)
  let dirty = false;
  let focusKey = null;

  const routeMode = () => routes.length > 0;
  /** What the days/weeks/dates editors change: the selected route, or the general schedule. */
  const cur = () => (routeMode() ? routes[Math.min(sel, routes.length - 1)] : schedule);

  /* ---------- containers ---------- */
  const routesEl = h('section', { class: 'panel' });
  const optionsEl = h('section', { class: 'panel' });
  const defaultsEl = h('section', { class: 'panel' });
  const weeksEl = h('section', { class: 'panel' });
  const datesEl = h('section', { class: 'panel' });
  const previewEl = h('section', { class: 'panel' });
  const barEl = h('div', { class: 'unsaved', hidden: true });
  container.append(
    h('div', { class: 'view-head' }, h('h1', {}, 'Entregas')),
    h('p', { class: 'hint', style: 'margin:-12px 0 20px;max-width:70ch' },
      'Define qué días entregas. Un pedido siempre sale en el primer día de entrega posterior al día en que se hace. Los pedidos que ya existen conservan su fecha.'),
    routesEl, optionsEl, defaultsEl, weeksEl, datesEl, previewEl, barEl);

  const markDirty = () => { dirty = true; renderPreview(); renderBar(); };

  const weekdayButton = (day, label, pressed, key, onToggle, disabled = false) => h('button', {
    class: 'weekday', type: 'button', 'aria-pressed': String(pressed), disabled, dataset: { key }, onClick: () => { focusKey = key; onToggle(); },
  }, label);

  function restoreFocus() {
    if (!focusKey) return;
    container.querySelector(`[data-key="${focusKey}"]`)?.focus();
    focusKey = null;
  }

  /* ---------- routes ---------- */
  function newRoute() {
    const base = routeMode() ? EMPTY_SCHEDULE : schedule; // the first route starts from the general days
    return {
      name: `Ruta ${routes.length + 1}`, hub: hubs[0]?.label ?? '', maxKm: defaultMaxKm,
      defaultDays: [...base.defaultDays], weeks: structuredClone(base.weeks ?? {}), blocked: [...(base.blocked ?? [])], extra: [...(base.extra ?? [])],
    };
  }

  function renderRoutes() {
    if (!routeMode()) {
      routesEl.replaceChildren(
        h('h2', {}, 'Rutas por día'),
        h('p', { class: 'hint', style: 'max-width:70ch' },
          'Hoy entregas los mismos días en toda la zona. Con rutas, cada una sale de su punto de partida en sus propios días (por ejemplo, jueves desde La Estrella, martes desde Montebello). El cliente marca su ubicación y solo ve los días de la ruta que le corresponde.'),
        h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => { routes = [newRoute()]; sel = 0; markDirty(); renderAll(); } }, 'Crear rutas por día'));
      return;
    }
    const route = cur();
    const hubKnown = hubs.some((x) => x.label === route.hub);
    routesEl.replaceChildren(
      h('h2', {}, 'Rutas por día'),
      h('p', { class: 'hint', style: 'max-width:70ch' },
        'Cada ruta tiene su punto de partida, sus días y su alcance. A cada dirección le corresponde la ruta cuyo punto de partida le queda más cerca (dentro del alcance). Los puntos de partida y las tarifas se editan en Ajustes.'),
      h('div', { class: 'chips' }, routes.map((r, i) => h('button', {
        class: 'weekday', type: 'button', 'aria-pressed': String(i === Math.min(sel, routes.length - 1)),
        onClick: () => { sel = i; renderAll(); },
      }, r.name || `Ruta ${i + 1}`)),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onClick: () => { routes.push(newRoute()); sel = routes.length - 1; markDirty(); renderAll(); } }, '+ Nueva ruta')),
      h('div', { class: 'form-grid', style: 'margin-top:16px;max-width:720px' },
        h('div', { class: 'field' }, h('label', { htmlFor: 'route-name' }, 'Nombre de la ruta'),
          h('input', { id: 'route-name', value: route.name, maxLength: 60, placeholder: 'Oriente', onInput: (e) => { route.name = e.target.value; markDirty(); } })),
        h('div', { class: 'field' }, h('label', { htmlFor: 'route-hub' }, 'Sale desde'),
          h('select', { id: 'route-hub', value: route.hub, onChange: (e) => { route.hub = e.target.value; markDirty(); renderRoutes(); } },
            ...(hubKnown ? [] : [h('option', { value: route.hub }, `${route.hub || 'Sin punto'} (ya no existe)`)]),
            ...hubs.map((x) => h('option', { value: x.label }, x.label)))),
        h('div', { class: 'field' }, h('label', { htmlFor: 'route-km' }, 'Alcance (km por carretera)'),
          h('input', { id: 'route-km', type: 'number', min: '1', max: '200', step: '1', value: String(route.maxKm ?? defaultMaxKm),
            onInput: (e) => { route.maxKm = e.target.valueAsNumber; markDirty(); } }))),
      !hubKnown && h('p', { class: 'notice notice--error' }, 'El punto de partida de esta ruta ya no existe en Ajustes: elige otro o la ruta no recibirá pedidos.'),
      h('div', { class: 'toolbar', style: 'margin:12px 0 0' },
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onClick: () => {
          if (!confirm(`¿Quitar la ruta "${route.name}"? Los pedidos que ya existen no se modifican.`)) return;
          routes.splice(sel, 1); sel = Math.max(0, sel - 1); markDirty(); renderAll();
        } }, 'Quitar esta ruta')));
  }

  /* ---------- general options (cutoff, how many weeks) ---------- */
  function renderOptions() {
    const cutoff = h('select', { id: 'cutoff', value: schedule.cutoffHour == null ? '' : String(schedule.cutoffHour), onChange: (e) => {
      schedule.cutoffHour = e.target.value === '' ? null : Number(e.target.value); markDirty();
    } }, h('option', { value: '' }, 'Sin hora de corte (cuenta todo el día)'),
    ...Array.from({ length: 24 }, (_, hour) => h('option', { value: String(hour) }, `Desde las ${String(hour).padStart(2, '0')}:00 cuenta como del día siguiente`)));

    const weeks = h('select', { id: 'choose-weeks', value: String(schedule.chooseWeeks ?? 3), onChange: (e) => { schedule.chooseWeeks = Number(e.target.value); markDirty(); } },
      ...[1, 2, 3, 4, 5, 6].map((n) => h('option', { value: String(n) }, n === 1 ? 'Solo la próxima semana (1 semana)' : `Las próximas ${n} semanas`)));

    optionsEl.replaceChildren(
      h('h2', {}, routeMode() ? 'Opciones para todas las rutas' : 'Opciones generales'),
      h('div', { class: 'field', style: 'max-width:460px' }, h('label', { htmlFor: 'cutoff' }, 'Hora de corte (hora de Bogotá)'), cutoff),
      h('div', { class: 'field', style: 'margin-top:16px;max-width:460px' }, h('label', { htmlFor: 'choose-weeks' }, 'Fechas que el cliente puede elegir', h('span', { class: 'hint' }, ' (el cliente escoge entre tus próximos días de entrega)')), weeks));
  }

  /* ---------- default weekdays ---------- */
  function renderDefaults() {
    const target = cur();
    defaultsEl.replaceChildren(
      h('h2', {}, routeMode() ? `Días de entrega de «${target.name || 'la ruta'}»` : 'Días de entrega habituales'),
      h('p', { class: 'hint' }, 'Se aplican a todas las semanas que no personalices abajo.'),
      h('div', { class: 'chips' }, WEEKDAYS.map(({ day, label }) => weekdayButton(day, label, target.defaultDays.includes(day), `d:${day}`, () => {
        const set = new Set(target.defaultDays);
        if (set.has(day)) set.delete(day); else set.add(day);
        target.defaultDays = sortDays(set);
        markDirty(); renderDefaults(); renderWeeks();
      }))));
    restoreFocus();
  }

  /* ---------- per-week overrides ---------- */
  function renderWeeks() {
    const target = cur();
    const rows = Array.from({ length: WEEKS_AHEAD }, (_, i) => {
      const monday = addDays(thisMonday, 7 * i);
      const override = target.weeks[monday];
      const days = override ?? target.defaultDays;
      return h('div', { class: 'week' },
        h('div', { class: 'week__label' }, `${dayMonth(monday)} – ${dayMonth(addDays(monday, 6))}`,
          h('small', {}, i === 0 ? 'Esta semana' : i === 1 ? 'Próxima semana' : ' ')),
        h('div', { class: 'chips' }, WEEKDAYS.map(({ day, label }) => {
          const date = dateOf(monday, day);
          return weekdayButton(day, label, days.includes(day), `w:${monday}:${day}`, () => {
            const set = new Set(days);
            if (set.has(day)) set.delete(day); else set.add(day);
            const next = sortDays(set);
            if (sameDays(next, target.defaultDays)) delete target.weeks[monday]; else target.weeks[monday] = next;
            markDirty(); renderWeeks();
          }, date <= today); // a delivery must be after today
        })),
        override && h('span', { class: 'tag' }, 'Personalizada'),
        override && h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => { delete target.weeks[monday]; markDirty(); renderWeeks(); } }, 'Restablecer'));
    });
    weeksEl.replaceChildren(
      h('h2', {}, 'Semana por semana'),
      h('p', { class: 'hint' }, 'Toca los días para cambiar solo esa semana (por ejemplo, una semana con festivo).'),
      ...rows);
    restoreFocus();
  }

  /* ---------- blocked / extra dates ---------- */
  function dateEditor(key, title, hint, addLabel) {
    const target = cur();
    const list = target[key].filter((d) => d >= today).sort();
    const input = h('input', { type: 'date', min: tomorrow, 'aria-label': title });
    return h('div', { style: 'margin-bottom:20px' },
      h('h3', { style: 'font-family:var(--font-body);font-size:1rem' }, title),
      h('p', { class: 'hint' }, hint),
      list.length ? h('ul', { class: 'date-list' }, list.map((d) => h('li', { class: 'date-pill' }, formatLong(d),
        h('button', { type: 'button', 'aria-label': `Quitar ${formatLong(d)}`, onClick: () => { target[key] = target[key].filter((x) => x !== d); markDirty(); renderDates(); } }, '×'))))
        : h('p', { class: 'hint' }, 'Ninguna por ahora.'),
      h('div', { class: 'toolbar', style: 'margin:0' }, input,
        h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => {
          if (!input.value || input.value < tomorrow) { toast('Elige una fecha futura.', { error: true }); return; }
          if (!target[key].includes(input.value)) target[key] = [...target[key], input.value];
          markDirty(); renderDates();
        } }, addLabel)));
  }
  function renderDates() {
    datesEl.replaceChildren(
      h('h2', {}, 'Fechas especiales'),
      dateEditor('blocked', 'Sin entregas (festivos, eventos)', 'Aunque sea un día de entrega, ese día no se entrega.', 'Bloquear fecha'),
      dateEditor('extra', 'Entregas extra', 'Un día adicional que normalmente no entregas.', 'Agregar fecha'));
  }

  /* ---------- preview + save bar ---------- */
  const withCutoff = (target) => (routeMode() ? routeSchedule(target, schedule) : target);

  function renderPreview() {
    const dates = upcomingDeliveryDates(withCutoff(cur()), 6);
    previewEl.replaceChildren(
      h('h2', {}, 'Así lo verán tus clientes'),
      h('p', { class: 'hint' }, routeMode() ? `Próximas fechas de «${cur().name || 'la ruta'}» con la configuración actual:` : 'Próximas fechas de entrega con la configuración actual:'),
      dates.length
        ? h('ol', { class: 'preview' }, dates.map((d) => h('li', {}, formatLong(d))))
        : h('p', { class: 'notice notice--error' }, 'No hay ninguna fecha de entrega: nadie podrá hacer pedidos hasta que elijas al menos un día.'));
  }

  function renderBar() {
    barEl.hidden = !dirty;
    if (!dirty) return;
    barEl.replaceChildren(
      h('p', {}, 'Tienes cambios sin guardar.'),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => { schedule = structuredClone(saved); routes = structuredClone(savedRoutes); sel = 0; dirty = false; renderAll(); } }, 'Descartar'),
      h('button', { class: 'btn btn--primary btn--sm', type: 'button', onClick: save }, 'Guardar cambios'));
  }

  const cleanTarget = (t) => ({
    ...t,
    weeks: Object.fromEntries(Object.entries(t.weeks).filter(([monday]) => monday >= thisMonday)),
    blocked: t.blocked.filter((d) => d >= today).sort(),
    extra: t.extra.filter((d) => d >= today).sort(),
  });

  async function save() {
    if (routeMode()) {
      const names = routes.map((r) => String(r.name ?? '').trim());
      const problem = routes.findIndex((r, i) => !names[i] || !hubs.some((x) => x.label === r.hub) || !(Number(r.maxKm) > 0));
      if (problem >= 0) { sel = problem; renderAll(); toast('Cada ruta necesita nombre, un punto de partida existente y un alcance en km.', { error: true }); return; }
      if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) { toast('Dos rutas tienen el mismo nombre.', { error: true }); return; }
      if (routes.every((r) => !upcomingDeliveryDates(routeSchedule(r, schedule), 1).length) && !confirm('Con esta configuración ninguna ruta tiene fechas y nadie podrá hacer pedidos. ¿Guardar de todos modos?')) return;
    } else if (!upcomingDeliveryDates(schedule, 1).length && !confirm('Con esta configuración no hay fechas de entrega y nadie podrá hacer pedidos. ¿Guardar de todos modos?')) return;

    const cleanedSchedule = cleanTarget(schedule);
    const cleanedRoutes = routes.map((r, i) => ({ ...cleanTarget(r), name: String(r.name).trim(), maxKm: Number(r.maxKm) || defaultMaxKm, id: r.id ?? `r${i + 1}` }));
    const ok = await guarded(async () => {
      await saveSetting('schedule', cleanedSchedule);
      await saveSetting('routes', cleanedRoutes);
      return true;
    },'No pudimos guardar el calendario. Inténtalo de nuevo.');
    if (!ok) return;
    saved = structuredClone(cleanedSchedule); schedule = structuredClone(cleanedSchedule);
    savedRoutes = structuredClone(cleanedRoutes); routes = structuredClone(cleanedRoutes);
    dirty = false;
    renderAll();
    toast('Calendario de entregas guardado.');
  }

  function renderAll() {
    renderRoutes(); renderOptions(); renderDefaults(); renderWeeks(); renderDates(); renderPreview(); renderBar();
  }

  const warnUnsaved = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', warnUnsaved);

  renderAll();
  return () => window.removeEventListener('beforeunload', warnUnsaved);
}
