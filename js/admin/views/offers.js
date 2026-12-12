// Offers: time-limited products with their flyer. The shop shows them with a countdown; the server enforces the rules.
import { money } from '../../format.js';
import { listOffers, patchProduct, saveOffer, uploadProductImage } from '../api.js';
import { badge, guarded, h, slugify, switchInput, toast } from '../ui.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // the server's limit
const MAX_SIDE = 1600;

/* The panel always works in Colombian time, whatever the computer is set to. */
const toInput = (iso) => (iso
  ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(new Date(iso)).replace(' ', 'T')
  : '');
const fromInput = (value) => `${value}:00-05:00`;
const whenText = (iso) => new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function offerState(o) {
  if (!o.active) return badge('neutral', 'Pausada');
  if (Date.now() >= Date.parse(o.offer_ends_at)) return badge('neutral', 'Terminada');
  if (o.offer_stock && o.offer_sold >= o.offer_stock) return badge('warning', 'Agotada');
  if (Date.now() < Date.parse(o.offer_starts_at)) return badge('info', 'Programada');
  return badge('success', 'Activa');
}

/** Flyers exported from design tools are often too heavy: they are reduced to a JPEG before uploading. */
async function fitImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_IMAGE_BYTES) return file;
  const canvas = h('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return new File([blob], 'offer.jpg', { type: 'image/jpeg' });
}

export async function mount(container) {
  let offers = await listOffers();
  let openDialog = null;

  const tbody = h('tbody');
  container.append(
    h('div', { class: 'view-head' },
      h('h1', {}, 'Ofertas'),
      h('button', { class: 'btn btn--primary btn--sm', type: 'button', onClick: () => openEditor(null) }, 'Nueva oferta')),
    h('p', { class: 'hint', style: 'margin:-12px 0 16px' }, 'La tienda muestra cada oferta solo entre su inicio y su fin, con cuenta regresiva.'),
    h('div', { class: 'card table-card' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Imagen', 'Oferta', 'Precio', 'Vigencia', 'Vendidas', 'Estado', 'Activa', ''].map((t) => h('th', { scope: 'col' }, t)))),
      tbody)),
  );

  async function reload() { offers = await listOffers(); render(); }

  function render() {
    if (!offers.length) {
      tbody.replaceChildren(h('tr', { class: 'empty-row' }, h('td', { colSpan: 8 }, 'Aún no hay ofertas. Crea la primera.')));
      return;
    }
    tbody.replaceChildren(...offers.map((o) => h('tr', { class: o.active ? '' : 'inactive' },
      h('td', {}, o.image_url ? h('img', { class: 'thumb', src: o.image_url, alt: '' }) : h('span', { class: 'thumb', role: 'img', 'aria-label': 'Sin imagen' })),
      h('td', {}, h('div', { class: 'cell-stack' }, h('strong', {}, o.name), h('small', {}, o.detail))),
      h('td', { class: 'money' }, money(o.price)),
      h('td', {}, h('div', { class: 'cell-stack' }, h('small', {}, `Desde ${whenText(o.offer_starts_at)}`), h('small', {}, `Hasta ${whenText(o.offer_ends_at)}`))),
      h('td', {}, o.offer_stock ? `${o.offer_sold} de ${o.offer_stock}` : String(o.offer_sold)),
      h('td', {}, offerState(o)),
      h('td', {}, switchInput({ checked: o.active, label: `Activa: ${o.name}`, onChange: async (checked, input) => {
        const row = await guarded(() => patchProduct(o.id, { active: checked }));
        if (row) { o.active = row.active; render(); } else input.checked = !checked;
      } })),
      h('td', {}, h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => openEditor(o) }, 'Editar')))));
  }

  function openEditor(offer) {
    const isNew = !offer;
    const draft = offer ?? { name: '', detail: '', description: '', price: '', active: true, image_url: null };
    let imageFile = null;
    let active = draft.active;

    const input = (type, value, extra = {}) => h('input', { type, value: value == null ? '' : String(value), ...extra });
    const field = (label, control, hint) => {
      control.setAttribute('aria-label', label);
      return h('div', { class: 'field' }, h('label', {}, label, hint && h('span', { class: 'hint' }, ` ${hint}`)), control);
    };
    const name = input('text', draft.name, { required: true, maxLength: 120, placeholder: 'Queso para buñuelos + leche' });
    const detail = input('text', draft.detail, { maxLength: 160, placeholder: '500 g de queso + 1 litro de leche' });
    const description = h('textarea', { rows: '3', maxLength: 500, value: draft.description ?? '', placeholder: 'Condiciones o detalles de la oferta' });
    const price = input('number', draft.price, { required: true, min: '0', step: '100' });
    const before = input('number', draft.compare_at_price, { min: '0', step: '100' }); // with min 1 the browser would only accept 101, 201…
    const starts = input('datetime-local', toInput(draft.offer_starts_at ?? new Date().toISOString()), { required: true });
    const ends = input('datetime-local', toInput(draft.offer_ends_at), { required: true });
    const stock = input('number', draft.offer_stock, { min: '1', step: '1' });
    const perOrder = input('number', draft.offer_max_per_order, { min: '1', max: '20', step: '1' });
    const deliverBy = input('date', draft.offer_deliver_by);

    const preview = h('div', {});
    const showPreview = (src) => preview.replaceChildren(...(src ? [h('img', { src, alt: 'Imagen de la oferta', style: 'max-width:100%;max-height:240px;border-radius:10px;display:block' })] : []));
    showPreview(draft.image_url);
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': 'Imagen de la oferta', onChange: async (e) => {
      const chosen = e.target.files[0];
      if (!chosen) return;
      imageFile = await fitImage(chosen).catch(() => null);
      if (!imageFile) { e.target.value = ''; toast('No pudimos leer esa imagen. Usa JPG, PNG o WebP.', { error: true }); return; }
      showPreview(URL.createObjectURL(imageFile));
    } });

    const submit = h('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, 'Guardar oferta');
    const dialog = h('dialog', { class: 'drawer', 'aria-label': isNew ? 'Nueva oferta' : `Editar ${offer.name}` });
    const form = h('form', { class: 'drawer__inner', onSubmit: async (e) => {
      e.preventDefault();
      if (ends.value <= starts.value) { toast('El fin de la oferta debe ser después del inicio.', { error: true }); return; }
      const amount = (control) => (control.value === '' ? null : Number(control.value));
      if (amount(before) != null && amount(before) <= Number(price.value)) { toast('El precio anterior debe ser mayor que el de la oferta (o déjalo vacío).', { error: true }); return; }
      submit.disabled = true; submit.textContent = 'Guardando…';
      const saved = await guarded(async () => saveOffer({
        id: offer?.id ?? `offer-${slugify(name.value).slice(0, 40) || 'new'}-${Date.now().toString(36)}`,
        name: name.value.trim(), detail: detail.value.trim(), description: description.value.trim(),
        price: Number(price.value), compare_at_price: amount(before),
        image_url: imageFile ? await uploadProductImage(imageFile) : draft.image_url,
        active, sort: offer?.sort ?? 0,
        offer_starts_at: fromInput(starts.value), offer_ends_at: fromInput(ends.value),
        offer_stock: amount(stock), offer_max_per_order: amount(perOrder), offer_deliver_by: deliverBy.value || null,
      }), 'No pudimos guardar la oferta. Revisa los datos e inténtalo de nuevo.');
      submit.disabled = false; submit.textContent = 'Guardar oferta';
      if (!saved) return;
      dialog.close();
      toast(`Oferta guardada: ${saved.name}`);
      await guarded(reload, 'La oferta se guardó, pero no pudimos actualizar la lista.');
    } },
    h('div', { class: 'drawer__head' }, h('h2', {}, isNew ? 'Nueva oferta' : 'Editar oferta'),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: () => dialog.close() }, 'Cerrar')),
    preview,
    h('div', { class: 'field' }, h('label', {}, 'Imagen con la información', h('span', { class: 'hint' }, ' (tu flyer)')), file),
    h('p', { class: 'hint' }, 'En alimentos, no escribas que sirven para alergias o intolerancia a la lactosa.'),
    field('Título', name),
    field('Qué incluye', detail),
    field('Condiciones', description, '(opcional)'),
    h('div', { class: 'form-grid' }, field('Precio de oferta (COP)', price), field('Precio anterior', before, '(opcional, sale tachado)')),
    h('div', { class: 'form-grid' }, field('Empieza', starts), field('Termina', ends)),
    h('div', { class: 'form-grid' }, field('Unidades disponibles', stock, '(vacío = sin límite)'), field('Máximo por pedido', perOrder, '(opcional)')),
    field('Entregar a más tardar', deliverBy, '(opcional: el cliente solo podrá elegir fechas hasta ese día)'),
    h('div', { class: 'field--inline' }, switchInput({ checked: active, label: 'Activa', onChange: (v) => { active = v; } }), h('span', {}, 'Activa (si la apagas queda en pausa)')),
    h('div', { class: 'drawer__foot' }, submit));

    dialog.append(form);
    dialog.addEventListener('close', () => { dialog.remove(); if (openDialog === dialog) openDialog = null; });
    document.body.append(dialog);
    openDialog = dialog;
    dialog.showModal();
    name.focus();
  }

  render();
  return () => { openDialog?.close(); };
}
