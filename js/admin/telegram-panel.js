// "Phones that receive orders" section of the settings screen (own backend only).
import { createTelegramLink, getTelegram, removeTelegramRecipient } from './api.js';
import { guarded, h, toast } from './ui.js';

const LINK_ERRORS = {
  TELEGRAM_NOT_CONFIGURED: 'Primero hay que configurar el bot de Telegram en el servidor.',
  TELEGRAM_UNREACHABLE: 'No pudimos comunicarnos con Telegram. Inténtalo de nuevo.',
  TOO_MANY_RECIPIENTS: 'Ya hay el máximo de teléfonos vinculados.',
};

export function telegramPanel() {
  const body = h('div', {}, h('p', { class: 'muted' }, 'Cargando…'));
  const panel = h('section', { class: 'panel' },
    h('h2', {}, 'Teléfonos que reciben los pedidos'),
    h('p', { class: 'hint' }, 'Cada teléfono vinculado recibe el mensaje de Telegram con los datos del cliente y puede confirmar pagos. Vincula solo personas de tu confianza.'),
    body);

  async function load() {
    const status = await guarded(getTelegram, 'No pudimos cargar los teléfonos.');
    if (status) render(status);
  }

  function render({ configured, recipients, max }) {
    const linkBox = h('div', {});
    const name = h('input', { id: 's-tg-name', maxLength: 40, placeholder: 'Nombre de la persona', 'aria-label': 'Nombre de la persona' });
    const button = h('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, 'Vincular teléfono');

    const form = h('form', { onSubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) { toast('Escribe el nombre de la persona.', { error: true }); return; }
      button.disabled = true;
      try {
        const { url } = await createTelegramLink(name.value.trim());
        showLink(linkBox, url);
      } catch (err) {
        toast(LINK_ERRORS[err.message] ?? 'No pudimos crear el enlace.', { error: true });
      }
      button.disabled = false;
    } },
    h('div', { class: 'form-grid' }, h('div', { class: 'field' }, h('label', { htmlFor: 's-tg-name' }, 'Agregar otro teléfono'), name)),
    h('div', { class: 'panel__actions' }, button));

    const row = (label, action) => h('li', { class: 'field--inline' }, h('span', { style: 'flex:1' }, label), action);
    body.replaceChildren(...[
      !configured && h('p', { class: 'notice' }, 'El bot de Telegram todavía no está configurado en el servidor.'),
      h('ul', { style: 'list-style:none;padding:0;display:grid;gap:8px' },
        row('Teléfono principal (configurado en el servidor)', null),
        recipients.map((r) => row(r.name, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onClick: async () => {
          if (!confirm(`¿Quitar a ${r.name}? Dejará de recibir los pedidos.`)) return;
          if (await guarded(() => removeTelegramRecipient(r.id))) { toast(`${r.name} ya no recibe pedidos.`); load(); }
        } }, 'Quitar')))),
      recipients.length < max ? form : h('p', { class: 'hint' }, `Máximo ${max} teléfonos además del principal.`),
      linkBox,
    ].filter(Boolean));
  }

  function showLink(box, url) {
    const copy = h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onClick: async () => {
      await navigator.clipboard.writeText(url).then(() => toast('Enlace copiado'), () => toast('Copia el enlace a mano.', { error: true }));
    } }, 'Copiar enlace');
    box.replaceChildren(h('div', { class: 'notice' },
      h('p', {}, 'Envía este enlace a la persona. Al abrirlo en su teléfono debe tocar "Iniciar" (Start). Sirve una sola vez y vence en 15 minutos.'),
      h('p', { style: 'word-break:break-all' }, url),
      h('div', { class: 'row-actions' }, copy,
        h('a', { class: 'btn btn--secondary btn--sm', target: '_blank', rel: 'noopener', href: `https://wa.me/?text=${encodeURIComponent(`Abre este enlace y toca "Iniciar" para recibir los pedidos de Alma Caprina: ${url}`)}` }, 'Enviar por WhatsApp'),
        h('button', { class: 'btn btn--primary btn--sm', type: 'button', onClick: load }, 'Ya lo hizo, actualizar'))));
  }

  load();
  return panel;
}
