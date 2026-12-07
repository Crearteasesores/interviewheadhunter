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
