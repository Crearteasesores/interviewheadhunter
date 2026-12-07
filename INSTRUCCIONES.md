# La IA de Susana: puesta en marcha

Este repositorio (interviewheadhunter) es el entrenador. Netlify lo publica solo cada vez que hay un cambio en GitHub.
La página de venta está en creartematch.com/ia-de-susana.html.

## Cómo funciona
- **Venta:** la persona paga en PayPal (enlace TMVQTV4AWDSAE, producto «Entrena tus entrevistas de trabajo»).
  PayPal avisa al entrenador, que suma 1 entrenamiento a ese email y le **envía automáticamente el email de acceso**.
  A Susana le llega una copia de aviso de cada venta.
- **Solo cuenta este producto.** PayPal avisa de todos los pagos de la cuenta (Impulsos, Al día…); el resto se ignora.
- **Uso:** el entrenamiento se gasta al pulsar «Analizar» y queda abierto 7 días (3 niveles + informe + modo headhunter).
- **Acceso ilimitado:** sgonzalez@crearteconsulting.com, los emails de `ALLOWED_EMAILS` y los candidatos de itinerarios que deis de alta en /admin.html.

## Paso 1. Contraseña de aplicación para enviar los emails (5 min)
1. Entra en https://myaccount.google.com con la cuenta que enviará los emails (recomendado: info@crearteconsulting.com).
2. Seguridad → activa la **Verificación en dos pasos** si no lo está.
3. Busca «Contraseñas de aplicación» → nombre: «IA de Susana» → Crear.
4. Copia la contraseña de 16 letras (solo se muestra una vez).
   Si en tu Google Workspace no aparece esta opción, el administrador debe permitirla en admin.google.com → Seguridad.

## Paso 2. App y webhook de PayPal (10 min)
1. https://developer.paypal.com → inicia sesión con la cuenta de PayPal de Crearte.
2. **Apps & Credentials** → pestaña **Live** → **Create App** (nombre: «IA de Susana», tipo Merchant).
3. Copia el **Client ID** y el **Secret**.
4. En la misma app, baja a **Live Webhooks** → **Add Webhook**:
   - Webhook URL: `https://DIRECCION-DEL-ENTRENADOR/.netlify/functions/paypal-webhook`
   - Eventos: **Payment capture completed** y **Checkout order completed**.
5. Guarda y copia el **Webhook ID**.

## Paso 3. Variables en Netlify (5 min)
Netlify → sitio del entrenador → Site configuration → Environment variables → Add variable:

| Variable | Valor |
|---|---|
| `PAYPAL_CLIENT_ID` | Client ID (paso 2) |
| `PAYPAL_SECRET` | Secret (paso 2) |
| `PAYPAL_WEBHOOK_ID` | Webhook ID (paso 2) |
| `SMTP_USER` | la cuenta del paso 1 (p. ej. info@crearteconsulting.com) |
| `SMTP_PASS` | la contraseña de aplicación del paso 1 |
| `ADMIN_KEY` | una contraseña larga para entrar en /admin.html |
| `ALLOWED_EMAILS` | ya la tenéis: emails con acceso ilimitado separados por comas |

Opcionales: `MAIL_FROM` (si envías desde un alias), `AVISOS_A` (quién recibe el aviso de venta; por defecto sgonzalez@),
`PRODUCTO_PAYPAL` (por defecto «Entrena tus entrevistas»), `ENTRENADOR_URL` (si usáis un dominio propio).

Después: Deploys → Trigger deploy → Deploy site.

**Ojo:** desde este cambio, solo entran los emails ilimitados y quien haya comprado.

## Paso 4. Prueba de compra
1. Compra el entrenamiento desde creartematch.com/ia-de-susana.html con un email tuyo que no sea ilimitado.
2. En 1-2 minutos: te llega el email de acceso, a Susana el aviso de venta, y la compra aparece en /admin.html.
3. Reembólsate el pago desde PayPal si quieres.

## Cuando paséis a 10 €
Crea en PayPal un nuevo enlace de pago con el **mismo nombre de producto** («Entrena tus entrevistas de trabajo») y 10 €.
Pégalo en `PAYPAL_IA_SUSANA` de crearte-config.js (web) y cambia los textos de precio. El entrenador no hay que tocarlo.

## Día a día (/admin.html)
- Candidato de itinerario → «Dar acceso ilimitado» (con la casilla marcada le llega el email de acceso).
- Alguien pagó con otro email → «Sumar entrenamientos» al email con el que quiere entrar.
- No le llegó el email → «Reenviar email de acceso».
- CRM → «Descargar CSV para el CRM».
