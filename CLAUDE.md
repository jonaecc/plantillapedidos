# Instrucciones para Claude

Este repositorio es una tienda de pedidos con fecha de retiro para un negocio chico de Argentina (pastelería, panadería, viandas, rotisería, etc.): una página pública donde el cliente arma su pedido y elige día y horario de retiro o envío, más un panel privado en `/admin/`, publicada en Netlify. Quien te habla es el dueño del negocio y probablemente **no sabe programar**: explicá todo en palabras simples, en español rioplatense, sin jerga.

## Cómo está armado
- `public/shared/negocio.mjs`: datos iniciales del negocio (nombre, color, logo, WhatsApp, dirección, franjas, productos de ejemplo). **Es el archivo para personalizar.** Respetá sus nombres de campos y su estructura.
- Productos, precios, fotos, franjas, cupos, zonas de envío y cobros se manejan **desde el panel** (Productos y Ajustes) y mandan sobre `negocio.mjs`. Si el dueño quiere cambiar un precio o un horario, primero decile que lo puede hacer desde el panel.
- `public/`: la web (tienda en `index.html` + `js/tienda.js`; panel en `admin/`). Los textos del panel están en `public/admin/js/views/` y los mensajes de WhatsApp en `public/admin/js/messages.js`.
- `public/shared/rules.mjs`: reglas compartidas (fechas, cupos, validación del pedido, seña). Un cambio acá afecta a la tienda y al servidor a la vez.
- `netlify/`: funciones del servidor (pedidos, panel, fotos, Mercado Pago, aviso diario). Tocalas solo si el pedido realmente lo necesita. El ciclo de vida del pedido (crear, cobrar, estados, mover de fecha, cancelar, vencer, revivir) vive entero en `netlify/lib/pedido.mjs`: cualquier cambio de estado o de cobro se hace ahí, no en el handler.
- `core/`: código común a todas las plantillas (respuestas HTTP, mails, ingreso al panel, segundo paso 2FA, conexión y aviso de pagos de Mercado Pago). No lo cambies dentro de un negocio: leé `core/LEEME.md`.
- `core/personalizar.mjs`: corre en cada deploy y genera `css/tokens.css` desde el color. No edites `tokens.css` a mano.
- `test/`: pruebas automáticas.
- Detalles técnicos: `docs/DOCUMENTACION-TECNICA.md`.

## Reglas
1. **Nunca** escribas claves, contraseñas ni tokens en ningún archivo (ADMIN_TOKEN, MP_CLIENT_ID, MP_CLIENT_SECRET, MP_ACCESS_TOKEN, RESEND_API_KEY). Van solo en Netlify → Keys and secrets. Si el dueño te pega una clave en el chat, no la uses y pedile que la cambie.
2. Hacé el cambio más chico que resuelva el pedido. No reorganices ni "mejores" código que no te pidieron.
3. Antes de terminar, corré `npm test` y `node core/personalizar.mjs`. Si algo falla, arreglalo o explicá por qué.
4. Al terminar, resumí en 2 o 3 líneas simples qué cambiaste y qué tiene que revisar el dueño en la vista previa.
5. Los textos visibles van en español rioplatense (vos), igual que el resto de la web.
6. Si el pedido es ambiguo o puede romper pedidos, cupos o cobros, preguntá antes de cambiar.
7. **Nunca subas cambios directo a `main`**: Netlify publica `main` en la web real. Subí siempre a una rama nueva y abrí un pull request; el merge lo hace el dueño después de revisar la vista previa de Netlify.
