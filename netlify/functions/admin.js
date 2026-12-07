// Panel de administración (admin.html). Protegido con la variable de entorno ADMIN_KEY.
const acc = require('../lib/access.js');
const { enviarAcceso } = require('../lib/mail.js');
const urlEntrenador = event => process.env.ENTRENADOR_URL || ('https://' + (event.headers.host || event.headers.Host));

const H = { 'Content-Type': 'application/json' };
const ok = d => ({ statusCode: 200, headers: H, body: JSON.stringify(d) });
const err = (c, m) => ({ statusCode: c, headers: H, body: JSON.stringify({ error: m }) });

async function listar(store) {
  const { blobs } = await store.list();
  const out = [];
  for (const b of blobs) out.push({ key: b.key, ...((await store.get(b.key, { type: 'json' })) || {}) });
  return out;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return err(405, 'Metodo no permitido');
  if (!process.env.ADMIN_KEY) return err(500, 'Falta ADMIN_KEY en Netlify');
  acc.init(event);

  let b;
  try { b = JSON.parse(event.body || '{}'); } catch { return err(400, 'JSON invalido'); }
  if (b.key !== process.env.ADMIN_KEY) return err(401, 'Clave incorrecta');

  const email = acc.norm(b.email);
  try {
    switch (b.action) {
      case 'consultar': {
        if (!email) return err(400, 'Falta email');
        return ok({ email, ilimitado: await acc.esIlimitado(email), cliente: await acc.getCliente(email) });
      }
      case 'sumar_creditos': {
        const n = parseInt(b.n, 10);
        if (!email || !n) return err(400, 'Falta email o número');
        const cliente = await acc.addCreditos(email, n, { origen: 'manual', nota: b.nota || '' });
        let mail = null;
        if (b.enviar_email && n > 0) mail = await enviarAcceso({ email, url: urlEntrenador(event), creditos: n }).catch(e => ({ enviado: false, motivo: e.message }));
        return ok({ email, cliente, mail });
      }
      case 'add_ilimitado': {
        if (!email) return err(400, 'Falta email');
        await acc.ilimitados().setJSON(email, { nota: b.nota || '', fecha: new Date().toISOString() });
        let mail = null;
        if (b.enviar_email) mail = await enviarAcceso({ email, url: urlEntrenador(event), ilimitado: true }).catch(e => ({ enviado: false, motivo: e.message }));
        return ok({ email, ilimitado: true, mail });
      }
      case 'quitar_ilimitado': {
        if (!email) return err(400, 'Falta email');
        await acc.ilimitados().delete(email);
        return ok({ email, ilimitado: await acc.esIlimitado(email) });
      }
      case 'reenviar_acceso': {
        if (!email) return err(400, 'Falta email');
        const il = await acc.esIlimitado(email), c = await acc.getCliente(email);
        const mail = await enviarAcceso({ email, url: urlEntrenador(event), creditos: c.creditos || 1, ilimitado: il }).catch(e => ({ enviado: false, motivo: e.message }));
        return ok({ email, mail });
      }
      case 'probar_paypal': {
        // Comprueba credenciales y webhook sin cobrar nada.
        const out = { client_id: !!process.env.PAYPAL_CLIENT_ID, secret: !!process.env.PAYPAL_SECRET, webhook_id: !!process.env.PAYPAL_WEBHOOK_ID };
        if (!out.client_id || !out.secret) return ok({ ...out, ok: false, motivo: 'Faltan PAYPAL_CLIENT_ID o PAYPAL_SECRET en Netlify' });
        const BASE = (process.env.PAYPAL_ENV || '').toLowerCase() === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
        const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`).toString('base64');
        const t = await fetch(`${BASE}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
        if (!t.ok) return ok({ ...out, ok: false, motivo: `PayPal rechaza el Client ID o el Secret (error ${t.status}). Revisa que sean los de la app «IA de Susana» en modo Live.` });
        out.credenciales = 'correctas';
        if (!out.webhook_id) return ok({ ...out, ok: false, motivo: 'Falta PAYPAL_WEBHOOK_ID en Netlify' });
        const { access_token } = await t.json();
        const w = await fetch(`${BASE}/v1/notifications/webhooks/${encodeURIComponent(process.env.PAYPAL_WEBHOOK_ID)}`, { headers: { Authorization: `Bearer ${access_token}` } });
        if (!w.ok) return ok({ ...out, ok: false, motivo: `PayPal no encuentra el webhook ${process.env.PAYPAL_WEBHOOK_ID} en esta app (error ${w.status}). Revisa el Webhook ID.` });
        const wh = await w.json();
        const eventos = (wh.event_types || []).map(e => e.name);
        const esperada = urlEntrenador(event).replace(/\/$/, '') + '/.netlify/functions/paypal-webhook';
        const urlOk = (wh.url || '').replace(/\/$/, '') === esperada;
        const evOk = eventos.includes('PAYMENT.CAPTURE.COMPLETED') || eventos.includes('CHECKOUT.ORDER.COMPLETED') || eventos.includes('*');
        return ok({ ...out, ok: urlOk && evOk, webhook_url: wh.url, url_esperada: esperada, url_ok: urlOk, eventos, eventos_ok: evOk,
          motivo: !urlOk ? 'La URL del webhook en PayPal no coincide con este sitio' : (!evOk ? 'Al webhook le falta el evento «Payment capture completed»' : '') });
      }
      case 'listar': {
        const [pagos, ilimitados, clientes] = await Promise.all([listar(acc.pagos()), listar(acc.ilimitados()), listar(acc.clientes())]);
        pagos.splice(0, pagos.length, ...pagos.filter(p => !p.otro_producto));
        pagos.sort((a, c) => (c.fecha || '').localeCompare(a.fecha || ''));
        return ok({ pagos, ilimitados, fijos: acc.emailsIlimitados(), clientes });
      }
      default: return err(400, 'Accion desconocida');
    }
  } catch (e) { return err(500, e.message); }
};
