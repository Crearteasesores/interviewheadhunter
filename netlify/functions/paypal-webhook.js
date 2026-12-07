// PayPal avisa aquí de cada pago. Se verifica la firma con PayPal y se suma 1 crédito
// (1 entrenamiento) por cada PRECIO_ENTRENAMIENTO euros al email con el que se pagó.
//
// Variables de entorno en Netlify:
//   PAYPAL_CLIENT_ID, PAYPAL_SECRET   -> app REST de PayPal (developer.paypal.com > Apps & Credentials, modo Live)
//   PAYPAL_WEBHOOK_ID                 -> ID del webhook creado en esa app apuntando a /.netlify/functions/paypal-webhook
//   PRODUCTO_PAYPAL (opcional)        -> texto del nombre del producto en PayPal; por defecto "Entrena tus entrevistas"
//   PRECIOS_VALIDOS (opcional)        -> importes por unidad aceptados si PayPal no manda el nombre; por defecto "5,10"
//   PAYPAL_ENV (opcional)             -> "sandbox" para pruebas; por defecto live
//   SMTP_USER / SMTP_PASS             -> para enviar el email de acceso (ver netlify/lib/mail.js)
//
// IMPORTANTE: el webhook recibe TODOS los pagos de la cuenta de PayPal (Impulsos, Al día, Itinerarios...).
// Solo se suman entrenamientos cuando el pago es de este producto.
const acc = require('../lib/access.js');
const { enviarAcceso } = require('../lib/mail.js');

const sinAcentos = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Devuelve cuántos entrenamientos compra este pedido (0 = no es este producto).
function creditosDelPedido(order, captura) {
  const clave = sinAcentos(process.env.PRODUCTO_PAYPAL || 'Entrena tus entrevistas');
  const pu = order.purchase_units?.[0] || {};
  const items = pu.items || [];
  const nuestros = items.filter(i => sinAcentos(i.name).includes(clave) || sinAcentos(i.description).includes(clave));
  if (nuestros.length) return nuestros.reduce((n, i) => n + (parseInt(i.quantity, 10) || 1), 0);
  if (items.length) return 0;                                   // hay productos, pero ninguno es este
  if (sinAcentos(pu.description).includes(clave) || sinAcentos(pu.soft_descriptor).includes(clave)) return 1;
  // Último recurso: PayPal no manda nombre. Solo se acepta si el importe es exactamente uno de los precios del producto.
  const importe = parseFloat(captura.amount?.value || '0');
  const validos = (process.env.PRECIOS_VALIDOS || '5,10').split(',').map(x => parseFloat(x));
  return validos.some(v => Math.abs(v - importe) < 0.01) ? 1 : 0;
}

const BASE = (process.env.PAYPAL_ENV || '').toLowerCase() === 'sandbox'
  ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';

async function paypalToken() {
  const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`).toString('base64');
  const r = await fetch(`${BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials'
  });
  if (!r.ok) throw new Error('PayPal OAuth ' + r.status);
  return (await r.json()).access_token;
}

const h = (headers, name) => headers[name] || headers[name.toLowerCase()];

async function verificarFirma(tk, event, evento) {
  const hd = event.headers || {};
  const r = await fetch(`${BASE}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auth_algo: h(hd, 'paypal-auth-algo'),
      cert_url: h(hd, 'paypal-cert-url'),
      transmission_id: h(hd, 'paypal-transmission-id'),
      transmission_sig: h(hd, 'paypal-transmission-sig'),
      transmission_time: h(hd, 'paypal-transmission-time'),
      webhook_id: process.env.PAYPAL_WEBHOOK_ID,
      webhook_event: evento
    })
  });
  if (!r.ok) return false;
  return (await r.json()).verification_status === 'SUCCESS';
}

async function getOrder(tk, id) {
  const r = await fetch(`${BASE}/v2/checkout/orders/${id}`, { headers: { Authorization: `Bearer ${tk}` } });
  if (!r.ok) throw new Error('PayPal order ' + r.status);
  return r.json();
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Metodo no permitido' };
  acc.init(event);

  let evento;
  try { evento = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, body: 'JSON invalido' }; }

  try {
    const tk = await paypalToken();
    if (!(await verificarFirma(tk, event, evento))) return { statusCode: 401, body: 'Firma no valida' };

    const tipo = evento.event_type;
    const res = evento.resource || {};
    let orderId;
    if (tipo === 'PAYMENT.CAPTURE.COMPLETED') {
      if (res.status && res.status !== 'COMPLETED') return { statusCode: 200, body: 'ignorado: ' + res.status };
      orderId = res.supplementary_data?.related_ids?.order_id;
    } else if (tipo === 'CHECKOUT.ORDER.COMPLETED') {
      orderId = res.id;
    } else {
      return { statusCode: 200, body: 'evento ignorado: ' + tipo };
    }
    if (!orderId) return { statusCode: 200, body: 'sin order id' };

    // Idempotencia: PayPal puede repetir el aviso, y pueden llegar los dos tipos de evento para el mismo pago.
    if (await acc.pagos().get(orderId, { type: 'json' })) return { statusCode: 200, body: 'ya procesado' };

    const order = await getOrder(tk, orderId);
    const email = acc.norm(order.payer?.email_address);
    const captura = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (!email || !captura || captura.status !== 'COMPLETED') return { statusCode: 200, body: 'pago no completado' };

    const importe = parseFloat(captura.amount?.value || '0');
    const creditos = creditosDelPedido(order, captura);
    if (creditos < 1) {
      await acc.pagos().setJSON(orderId, { otro_producto: true, email, importe, fecha: new Date().toISOString() });
      return { statusCode: 200, body: 'pago de otro producto: ignorado' };
    }

    const nombre = [order.payer?.name?.given_name, order.payer?.name?.surname].filter(Boolean).join(' ');
    await acc.pagos().setJSON(orderId, {
      email, nombre, importe, moneda: captura.amount?.currency_code, creditos,
      captura: captura.id, fecha: new Date().toISOString()
    });
    await acc.addCreditos(email, creditos, { origen: 'paypal', order: orderId, importe });

    // Email de acceso automático. Si falla, el crédito ya está sumado: se puede reenviar desde el panel.
    let mail;
    try {
      const url = process.env.ENTRENADOR_URL || ('https://' + (event.headers.host || event.headers.Host));
      mail = await enviarAcceso({ email, nombre, url, creditos, origen: 'paypal' });
    } catch (e) { mail = { enviado: false, motivo: e.message }; }
    const p = await acc.pagos().get(orderId, { type: 'json' });
    await acc.pagos().setJSON(orderId, { ...p, email_acceso: mail.enviado ? 'enviado' : ('NO enviado: ' + mail.motivo) });
    return { statusCode: 200, body: 'ok' };
  } catch (e) {
    // 500 → PayPal reintentará el aviso más tarde.
    return { statusCode: 500, body: 'Error: ' + e.message };
  }
};
