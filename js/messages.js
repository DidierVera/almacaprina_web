// Customer-facing error copy (Spanish). Code and the database raise stable English error
// codes (e.g. 'EMPTY_ORDER'); this is the only place that maps them to user-visible text.
const ERROR_MESSAGES = {
  STORE_NOT_CONFIGURED: 'La tienda aún no está configurada.',
  INVALID_NAME: 'Escribe tu nombre.',
  INVALID_PHONE: 'Escribe un celular válido.',
  INVALID_EMAIL: 'El correo no es válido.',
  INVALID_ADDRESS: 'Escribe tu dirección y barrio.',
  EMPTY_ORDER: 'El pedido está vacío o es demasiado grande.',
  INVALID_QUANTITY: 'Una cantidad no es válida.',
  PRODUCT_UNAVAILABLE: 'Un producto de tu pedido ya no está disponible.',
  OFFER_ENDED: 'La oferta de tu pedido ya terminó. Quítala y vuelve a intentarlo.',
  OFFER_SOLD_OUT: 'No quedan suficientes unidades de la oferta. Baja la cantidad o quítala.',
  OFFER_LIMIT: 'Superaste el máximo por pedido de la oferta.',
  OFFER_DELIVERY_DATE: 'La oferta no alcanza a entregarse en esa fecha. Elige una anterior o quítala.',
  PAYMENT_UNAVAILABLE:'Ese método de pago no está disponible.',
  PROOF_REQUIRED: 'Adjunta el comprobante de la transferencia.',
  CONSENT_REQUIRED: 'Debes autorizar el tratamiento de tus datos para hacer el pedido.',
  LOCATION_REQUIRED: 'Marca tu ubicación en el mapa.',
  OUT_OF_COVERAGE: 'Tu dirección queda fuera de la zona de entrega.',
  INVALID_DELIVERY_DATE: 'Esa fecha de entrega ya no está disponible. Elige otra.',
  NO_DELIVERY_DATE: 'No hay fechas de entrega disponibles por ahora.',
  TOO_MANY_REQUESTS: 'Demasiados intentos seguidos. Espera unos minutos o escríbenos por WhatsApp.',
  TOO_MANY_ORDERS: 'Demasiados pedidos seguidos. Escríbenos por WhatsApp.',
  UPLOAD_FAILED: 'No pudimos subir el comprobante. Revisa que sea una imagen o PDF de máximo 5 MB.',
  UNKNOWN: 'No pudimos enviar tu pedido. Inténtalo de nuevo.',
};

export function errorMessage(err) {
  return ERROR_MESSAGES[err?.message] ?? ERROR_MESSAGES.UNKNOWN;
}
