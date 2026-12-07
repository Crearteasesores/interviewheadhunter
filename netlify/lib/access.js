// Acceso al entrenador: emails ilimitados (Crearte / itinerarios) y créditos de pago (1 pago = 1 entrenamiento).
// Los datos se guardan en Netlify Blobs (no hace falta base de datos externa).
const { getStore, connectLambda } = require('@netlify/blobs');
const crypto = require('crypto');

const ADMIN_EMAILS_FIJOS = ['sgonzalez@crearteconsulting.com'];
const SESION_DIAS = 7; // un entrenamiento pagado se puede completar durante 7 días

function init(event) {
  try { connectLambda(event); } catch (e) { /* ya conectado o entorno local */ }
}

const norm = e => (e || '').trim().toLowerCase();

function emailsIlimitados() {
  const env = (process.env.ALLOWED_EMAILS || '').split(',').map(norm).filter(Boolean);
  return [...new Set([...ADMIN_EMAILS_FIJOS, ...env])];
}
const ilimitados = () => getStore('ilimitados'); // email -> {nota, fecha}  (candidatos de itinerarios, añadidos desde el panel)
async function esIlimitado(email) {
  if (emailsIlimitados().includes(norm(email))) return true;
  return !!(await ilimitados().get(norm(email), { type: 'json' }));
}

const clientes = () => getStore('clientes');   // email -> {creditos, compras[], usos[]}
const sesiones = () => getStore('sesiones');   // token -> {email, creado, expira}
const pagos = () => getStore('pagos');         // orderId -> {email, importe, creditos, fecha}

async function getCliente(email) {
  return (await clientes().get(norm(email), { type: 'json' })) || { creditos: 0, compras: [], usos: [] };
}
async function saveCliente(email, data) {
  await clientes().setJSON(norm(email), data);
}

async function addCreditos(email, n, info) {
  const c = await getCliente(email);
  c.creditos = Math.max(0, (c.creditos || 0) + n);
  c.compras = c.compras || [];
  c.compras.push({ fecha: new Date().toISOString(), creditos: n, ...(info || {}) });
  await saveCliente(email, c);
  return c;
}

// Gasta 1 crédito y abre una sesión de entrenamiento. Devuelve el token o null si no hay créditos.
async function consumirCredito(email) {
  const c = await getCliente(email);
  if ((c.creditos || 0) < 1) return null;
  const token = crypto.randomBytes(24).toString('hex');
  const ahora = Date.now();
  c.creditos -= 1;
  c.usos = c.usos || [];
  c.usos.push({ fecha: new Date(ahora).toISOString(), token: token.slice(0, 8) });
  await saveCliente(email, c);
  await sesiones().setJSON(token, { email: norm(email), creado: ahora, expira: ahora + SESION_DIAS * 864e5 });
  return token;
}

// Si el análisis falla justo después de cobrar el crédito, se devuelve.
async function devolverCredito(email, token) {
  const c = await getCliente(email);
  c.creditos = (c.creditos || 0) + 1;
  if (c.usos && c.usos.length) c.usos.pop();
  await saveCliente(email, c);
  if (token) await sesiones().delete(token);
}

async function sesionValida(email, token) {
  if (!token) return false;
  const s = await sesiones().get(token, { type: 'json' });
  return !!(s && s.email === norm(email) && s.expira > Date.now());
}

module.exports = {
  init, norm, esIlimitado, emailsIlimitados, getCliente, saveCliente, addCreditos,
  consumirCredito, devolverCredito, sesionValida, clientes, pagos, ilimitados, SESION_DIAS
};
