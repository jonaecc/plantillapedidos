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
- `docs/MAPA-DEL-PROYECTO.md`: el mapa del proyecto (qué hace cada archivo y función, qué tocar para cada cambio). Detalles técnicos: `docs/DOCUMENTACION-TECNICA.md`.









## Antes de modificar: el mapa y cómo no romper nada
- **Leé primero `docs/MAPA-DEL-PROYECTO.md`.** Dice qué hace cada carpeta y cada función, qué archivo tocar para cada tipo de cambio (colores, textos, un campo nuevo, una pantalla nueva, un estado nuevo…) y cuáles son las zonas delicadas.
- **Si el cambio es grande** (una función nueva, tocar cómo se guarda, se cobra o se cambia de estado algo, o mover archivos de lugar), antes de escribir código pedile a Claude que use la skill **`codebase-design`** (del plugin *mattpocock-skills*). Es la que usamos para la revisión de arquitectura de estas plantillas: mira qué módulos concentran el trabajo, dónde están los puntos de entrada y qué lógica se está escapando fuera de su módulo, y propone dónde conviene poner lo nuevo para no repetir ni dispersar nada. Si no la tenés instalada, pedile a Claude que la busque entre los plugins. Si no está disponible, hacé a mano estas tres preguntas antes de escribir código: (1) ¿esto pertenece al módulo del ciclo de vida (`netlify/lib/pedido.mjs`)? Entonces va ahí. (2) ¿hay una sola puerta para este cambio o la lógica va a quedar repetida en un handler y en una pantalla? (3) ¿se puede probar con un test que llame a la función como lo haría el handler?
- **Cómo no romper nada:**
  1. Leé `netlify/lib/pedido.mjs` y los tests de esa zona (`test/checkout.test.mjs`, `test/seguridad.test.mjs`, `test/admin.test.mjs`). Corré `npm test` antes y después.
  2. **Un solo camino** para el estado, los cobros y lo que ocupa lugar: todo pasa por `netlify/lib/pedido.mjs`. No guardes datos desde un handler ni desde una pantalla.
  3. **Nunca leas, modifiques y guardes sin condición.** Usá las funciones de lectura y guardado que ya existen (guardan solo si nadie cambió en el medio y reintentan).
  4. Lo que se toma (lugares, cupos, stock o créditos) se libera **una sola vez**: ante la duda, preferí perder uno antes que liberarlo dos veces.
  5. **Mercado Pago** siempre se verifica por su API (monto, moneda y referencia). Un aviso repetido no puede aplicarse dos veces.
  6. Seguí leyendo los datos viejos: los campos nuevos son opcionales.
  7. Todo texto del cliente se muestra como texto (`textContent`); nada de HTML ni scripts en línea (la web tiene CSP estricta).
  8. Un comportamiento nuevo lleva su test. **No edites un test para que pase**: si falla, entendé por qué antes de tocarlo.
  9. Un cambio por vez, en una rama y con pull request. Si agregaste, renombraste o borraste funciones: `node docs/generar-mapa.mjs`.

## Reglas
1. **Nunca** escribas claves, contraseñas ni tokens en ningún archivo (ADMIN_TOKEN, MP_CLIENT_ID, MP_CLIENT_SECRET, MP_ACCESS_TOKEN, RESEND_API_KEY). Van solo en Netlify → Keys and secrets. Si el dueño te pega una clave en el chat, no la uses y pedile que la cambie.
2. Hacé el cambio más chico que resuelva el pedido. No reorganices ni "mejores" código que no te pidieron.
3. Antes de terminar, corré `npm test` y `node core/personalizar.mjs`. Si algo falla, arreglalo o explicá por qué.
4. Al terminar, resumí en 2 o 3 líneas simples qué cambiaste y qué tiene que revisar el dueño en la vista previa.
5. Los textos visibles van en español rioplatense (vos), igual que el resto de la web.
6. Si el pedido es ambiguo o puede romper pedidos, cupos o cobros, preguntá antes de cambiar.
7. **Nunca subas cambios directo a `main`**: Netlify publica `main` en la web real. Subí siempre a una rama nueva y abrí un pull request; el merge lo hace el dueño después de revisar la vista previa de Netlify.
8. Si agregaste, renombraste o borraste funciones, corré `node docs/generar-mapa.mjs` para actualizar el mapa (`npm test` falla si quedó viejo).
