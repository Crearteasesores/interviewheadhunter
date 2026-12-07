// Email de acceso al entrenador. Sale por SMTP (Google Workspace / Gmail con contraseña de aplicación).
// Variables de entorno:
//   SMTP_USER   -> cuenta que envía (p. ej. info@crearteconsulting.com)
//   SMTP_PASS   -> contraseña de aplicación de esa cuenta (no la contraseña normal)
//   SMTP_HOST   -> opcional, por defecto smtp.gmail.com
//   MAIL_FROM   -> opcional, dirección que ve el cliente si es un alias (p. ej. info@ siendo SMTP_USER sgonzalez@)
//   MAIL_FROM_NAME -> opcional, por defecto "Susana González · Crearte Match"
//   AVISOS_A    -> opcional, quién recibe copia de cada venta (por defecto sgonzalez@crearteconsulting.com)
const nodemailer = require('nodemailer');

function transport() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: 465, secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function cuerpoAcceso({ nombre, email, url, creditos, ilimitado }) {
  const hola = nombre ? `Hola, ${esc(nombre.split(' ')[0])}:` : 'Hola:';
  const que = ilimitado
    ? 'Ya tienes <b>acceso ilimitado</b> a la IA de Susana, tu entrenadora de entrevistas con el método STAR. Puedes usarla tantas veces como quieras.'
    : `Gracias por tu compra. Ya tienes <b>${creditos} entrenamiento${creditos === 1 ? '' : 's'}</b> con la IA de Susana, tu entrenadora de entrevistas con el método STAR.`;
  const pasos = ilimitado ? '' : `
      <tr><td style="padding:4px 0;font-size:15px;color:#1e293b">3. Al pulsar «Analizar» empieza tu entrenamiento: tienes <b>7 días</b> para completar los 3 niveles y descargar tu informe.</td></tr>`;
  return `<!DOCTYPE html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 0"><tr><td align="center">
  <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">
    <tr><td style="background:#0f2544;padding:22px 28px;color:#ffffff;font-size:18px;font-weight:bold">La IA de Susana · <span style="color:#c4b5fd">Crearte Match</span></td></tr>
    <tr><td style="padding:28px">
      <p style="font-size:15px;color:#1e293b;margin:0 0 14px">${hola}</p>
      <p style="font-size:15px;color:#1e293b;line-height:1.6;margin:0 0 18px">${que}</p>
      <p style="text-align:center;margin:26px 0">
        <a href="${esc(url)}" style="background:#7c3aed;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:10px;display:inline-block;font-size:16px">Empezar mi entrenamiento →</a>
      </p>
      <p style="font-size:14px;color:#475569;margin:0 0 8px"><b>Cómo entrar:</b></p>
      <table cellpadding="0" cellspacing="0">
        <tr><td style="padding:4px 0;font-size:15px;color:#1e293b">1. Abre <a href="${esc(url)}" style="color:#7c3aed">${esc(url.replace(/^https?:\/\//, ''))}</a></td></tr>
        <tr><td style="padding:4px 0;font-size:15px;color:#1e293b">2. Escribe este email: <b>${esc(email)}</b></td></tr>${pasos}
      </table>
      <p style="font-size:14px;color:#475569;line-height:1.6;margin:22px 0 0">Ten a mano tu CV en PDF y la oferta de empleo que quieres preparar. Si tienes cualquier problema, responde a este email.</p>
      <p style="font-size:15px;color:#1e293b;margin:22px 0 0">Susana González<br><span style="color:#64748b;font-size:13px">Crearte Match · Crearte Consulting</span></p>
    </td></tr>
  </table></td></tr></table></body></html>`;
}

async function enviarAcceso({ email, nombre, url, creditos = 1, ilimitado = false, origen = '' }) {
  const t = transport();
  if (!t) return { enviado: false, motivo: 'Falta SMTP_USER o SMTP_PASS' };
  const dir = process.env.MAIL_FROM || process.env.SMTP_USER;
  const from = `"${process.env.MAIL_FROM_NAME || 'Susana González · Crearte Match'}" <${dir}>`;
  await t.sendMail({
    from, to: email, replyTo: dir,
    subject: ilimitado ? 'Tu acceso a la IA de Susana' : 'Tu acceso a la IA de Susana: ya puedes empezar tu entrenamiento',
    html: cuerpoAcceso({ nombre, email, url, creditos, ilimitado })
  });
  const avisos = process.env.AVISOS_A || 'sgonzalez@crearteconsulting.com';
  if (avisos && origen === 'paypal') {
    await t.sendMail({
      from, to: avisos,
      subject: `Nueva venta · La IA de Susana · ${email}`,
      text: `${nombre || ''} <${email}> ha comprado ${creditos} entrenamiento(s) con PayPal.\nYa le ha llegado el email de acceso.\nPanel: ${url.replace(/\/$/, '')}/admin.html`
    }).catch(() => {});
  }
  return { enviado: true };
}

module.exports = { enviarAcceso };
