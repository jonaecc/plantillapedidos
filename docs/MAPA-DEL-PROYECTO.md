# 🗺️ Mapa del proyecto · Pedidos con fecha de retiro

Para qué sirve: antes de cambiar el diseño o agregar una función, mirá acá **qué hace cada archivo, qué tocar para cada tipo de cambio y qué zonas son delicadas**. Está pensado para vos y para la IA que te ayude (Claude lee este archivo antes de tocar código).

> La parte de abajo (**Mapa de funciones**) la arma sola el script `docs/generar-mapa.mjs` leyendo los comentarios del código. Si agregás, renombrás o borrás una función, corré `node docs/generar-mapa.mjs`. Si te olvidás, `npm test` te avisa.

## 1. Qué hay en cada carpeta

```
public/
  index.html                    la página del cliente
  css/                          tokens.css (se genera solo, no se edita), base.css, tienda.css (web), admin.css (panel)
  js/tienda.js                  todo lo que hace la web del cliente
  shared/negocio.mjs            los datos iniciales del negocio (único archivo que se edita para arrancar)
  shared/rules.mjs              reglas que comparten la web y el servidor: validación, totales, fechas, ajustes
  core/                         ingreso al panel y ayudas para armar pantallas (común a todas las plantillas)
  admin/index.html, login.html  el panel y su pantalla de ingreso
  admin/js/                     main (las pestañas), api (las llamadas al servidor), ui (piezas), messages (WhatsApp)
  admin/js/views/               una pantalla del panel por archivo
netlify/
  functions/                    las puertas de entrada: cada archivo atiende una ruta o corre solo
  lib/pedido.mjs                 EL CICLO DE VIDA DE EL PEDIDO: crear, cobrar la seña, cambiar de estado, mover de fecha, cancelar y vencer
  lib/handler.mjs               atiende a la web del cliente
  lib/admin-handler.mjs         atiende al panel
  lib/data.mjs, stores.mjs      cómo se leen y guardan los datos
  lib/metrics.mjs, reminders.mjs  números del inicio y aviso diario por correo
core/                           código común a todas las plantillas: NO se toca (ver core/LEEME.md)
test/                           pruebas automáticas (npm test)
docs/                           esta guía, la documentación técnica y el generador del mapa
```

## 2. El recorrido de un pedido

1. El cliente arma su pedido en `public/js/tienda.js` (productos, fecha y franja de retiro o envío) y lo manda a `/api/pedidos`.
2. `netlify/lib/handler.mjs` revisa los datos con `validateOrder` (de `rules.mjs`) y llama a `createOrder` de `netlify/lib/pedido.mjs`.
3. `pedido.mjs` toma los cupos de la franja con una escritura condicional y guarda el pedido. Si hay seña online, `startPayment` abre el cobro de Mercado Pago.
4. Mercado Pago avisa a `netlify/functions/mp-webhook.mjs`, que verifica el pago por la API y llama a `applyPayment`.
5. El dueño ve el pedido en el panel y lo mueve con `changeStatus`, `rescheduleOrder`, `cancelOrder` o `recordPayment` (siempre del mismo módulo).
6. Los pedidos sin pagar a tiempo se liberan solos con `releaseExpired` (los cupos vuelven una sola vez).

**Regla de oro:** cualquier cambio de estado, de cobro o de lugar ocupado pasa por `netlify/lib/pedido.mjs`. Ni las pantallas ni los handlers guardan datos por su cuenta.

## 3. Quiero cambiar… → tocá…

| Quiero cambiar… | Tocá… |
|---|---|
| El **color** de toda la web | `color` en `public/shared/negocio.mjs` (el resto de los colores salen de ese). No edites `tokens.css`. |
| **Tipografías, tamaños, espacios, bordes y botones** de la web del cliente | `public/css/tienda.css` |
| Lo mismo, pero del panel | `public/css/admin.css` |
| **Logo, nombre o frase** | `public/shared/negocio.mjs` (y el archivo del logo en `public/`) |
| El **encabezado o la estructura** de la página del cliente | `public/index.html` |
| **Textos** de la web del cliente | `public/js/tienda.js` |
| **Textos y pantallas** del panel | `public/admin/js/views/` (un archivo por pantalla; el mapa de abajo dice cuál es cuál) |
| Los **mensajes de WhatsApp** que arma el panel | `public/admin/js/messages.js` |
| Un **campo nuevo en el formulario** del cliente | 1) `validateOrder` en `public/shared/rules.mjs` (validarlo) · 2) `public/js/tienda.js` (dibujarlo y mandarlo) · 3) `netlify/lib/pedido.mjs` (guardarlo al crear) · 4) `public/admin/js/views/pedido-dialog.js` (mostrarlo en el panel) · 5) un test |
| Un **ajuste nuevo editable desde el panel** | `normalizeConfig` en `public/shared/rules.mjs` (validar y guardar) · `public/admin/js/views/ajustes.js` (el campo) · `publicConfig` en `netlify/lib/handler.mjs` si la web lo necesita ver |
| Una **pantalla nueva en el panel** | Un archivo nuevo en `public/admin/js/views/` con una función `render(root, ctx)` y sumarlo a `RUTAS` en `public/admin/js/main.js` |
| Un **estado nuevo** | La lista de estados en `public/shared/rules.mjs` · `changeStatus` en `netlify/lib/pedido.mjs` · el color de la etiqueta en `public/css/admin.css` · un test |
| Los **números del Inicio** del panel | `netlify/lib/metrics.mjs` |
| El **aviso diario por correo** | `netlify/lib/reminders.mjs` |
| Cuántos pedidos puede hacer una misma persona por día | `MAX_PER_IP_PER_DAY` en `netlify/lib/handler.mjs` |
| Cambiar cómo se cobra con Mercado Pago (conexión, seña, avisos de pago) | `netlify/lib/mp.mjs` y `netlify/lib/handler.mjs`. **Zona delicada**: toca plata. Preguntá antes. |
| **Cualquier cosa de `core/`** (ingreso, 2FA, correo, fotos) | No se toca dentro de un negocio: leé `core/LEEME.md`. |

## 4. Agregar una función nueva: paso a paso

1. **Pensá dónde vive.** ¿Es una regla (cómo se calcula o se valida algo)? → `public/shared/rules.mjs`. ¿Cambia el estado, el cobro o los datos guardados de el pedido? → `netlify/lib/pedido.mjs`. ¿Es solo mostrar algo? → una pantalla del panel o `public/js/tienda.js`.
2. **Una sola puerta.** Si el cambio toca datos, creá o ampliá una función de `netlify/lib/pedido.mjs` y llamala desde el handler. No guardes datos desde una pantalla ni desde el handler directamente.
3. **Guardá con condición.** Usá las funciones que ya existen para leer y guardar (relen y guardan solo si nadie cambió en el medio). No inventes una lectura-modificación-escritura nueva.
4. **Escribí el test primero o junto con el cambio.** Mirá cómo se prueba algo parecido (`test/checkout.test.mjs`, `test/seguridad.test.mjs`, `test/admin.test.mjs`) y copiá el estilo. Probá también el caso "dos personas a la vez".
5. **Corré todo:** `npm test` y `node core/personalizar.mjs`. Si agregaste funciones: `node docs/generar-mapa.mjs`.
6. **Un cambio por vez**, en una rama nueva y con pull request. Mirá la vista previa de Netlify antes de aprobar.

**Si el cambio es grande** (una función nueva, tocar cómo se guarda, se cobra o se cambia de estado algo, o mover archivos de lugar), antes de escribir código pedile a Claude que use la skill **`codebase-design`** (del plugin *mattpocock-skills*). Es la que usamos para la revisión de arquitectura de estas plantillas: mira qué módulos concentran el trabajo, dónde están los puntos de entrada y qué lógica se está escapando fuera de su módulo, y propone dónde conviene poner lo nuevo para no repetir ni dispersar nada. Si no la tenés instalada, pedile a Claude que la busque entre los plugins.

## 5. Zonas delicadas (no las esquives)

- **Cupos por franja**: se toman y se liberan con escrituras condicionales, siempre desde `pedido.mjs`. Liberar un cupo dos veces es peor que no liberarlo: ante la duda, preferí perder un cupo antes que regalar uno de más.
- **Estado y cobro del pedido**: solo por las funciones de `pedido.mjs`. Nunca guardar un pedido leyéndolo y escribiéndolo sin condición.
- **Ubicación y envíos** (`netlify/lib/geo.mjs`): las consultas de mapa las hace siempre el servidor, nunca el navegador.
- **Mercado Pago**: un pago nunca se da por bueno por lo que diga la URL de vuelta. Se consulta a Mercado Pago (monto, moneda y referencia) antes de marcar algo como pagado, y el aviso de pago repetido no puede aplicarse dos veces. Si cambiás algo de `netlify/lib/mp.mjs` o de `applyPayment`, correr las pruebas de pagos y pensar qué pasa si el aviso llega dos veces o tarde.
- **Datos viejos**: si cambiás la forma de un pedido, los que ya están guardados tienen que seguir funcionando (campos nuevos siempre opcionales).
- **Texto del cliente = texto**: todo lo que escribe un cliente se muestra con `textContent`, nunca como HTML. La web tiene una política de seguridad estricta (CSP) que no deja scripts ni estilos escritos dentro del HTML.
- **Hora de Argentina**: usá las funciones de fecha de `public/shared/rules.mjs`, nunca la zona horaria del navegador ni del servidor.
- **Claves**: nunca en archivos (solo en Netlify → Keys and secrets).

## 6. Mapa de funciones (se arma solo)

<!-- AUTO:INICIO (no editar a mano: lo arma docs/generar-mapa.mjs) -->

### Puertas de entrada del servidor

- `netlify/functions/admin.mjs` — atiende `/api/admin/*`.
- `netlify/functions/fotos.mjs` — atiende `/fotos/:id`.
- `netlify/functions/mp-oauth.mjs` — atiende `/api/mp/oauth/callback`.
- `netlify/functions/mp-webhook.mjs` — atiende `/api/mp/webhook`.
- `netlify/functions/pedidos.mjs` — atiende `/api/pedidos`.
- `netlify/functions/recordatorio-diario.mjs` — se ejecuta sola (programada: `0 * * * *`).

### Datos que guarda la app (Netlify Blobs)

- `pedidos` — pedidos activos (clave = fecha_código)
- `archivo` — pedidos cancelados (historial)
- `codigos` — índice: código del pedido → dónde está guardado
- `cupos` — lo ya comprometido por día (pedidos, franjas, unidades)
- `limites` — topes por dispositivo, intentos de login, pagos en espera
- `config` — ajustes y productos editables desde el panel
- `clientes` — notas por cliente
- `fotos` — fotos de los productos

### Servidor: la lógica del negocio

#### `netlify/lib/admin-handler.mjs`

API del panel: /api/admin/* (solo con sesión iniciada, salvo login).

- `createAdminHandler(stores, { adminToken = "", sessionSecret = "", mp = null, oauth = null, mailer = null, siteUrl = "", geo = null, reverse = null, twoFactorOff = false } = {})`
- También exporta: `CSRF_HEADER`.

#### `netlify/lib/data.mjs`

Capa de datos: configuración, productos, pedidos (activos y archivados), cupos por día y clientes. stores = makeStores(getStore) (Netlify Blobs, o un reemplazo igual en los tests).

- `loadConfig(stores)`
- `configVersion(stores)` — "Versión" de los ajustes guardados (el etag): la pantalla de Ajustes la manda al guardar, y si otra persona (u otra pestaña) guardó en el medio, el servidor avisa en vez de pisar sus cambios. "0" = todavía no hay ajustes guardados.
- `saveConfig(stores, cfg, { version } = {})` — Con version: guarda solo si los ajustes siguen en esa versión (devuelve { ok: false } si cambiaron). Sin version: guarda siempre.
- `loadProducts(stores)`
- `saveProducts(stores, list, now = new Date())`
- `updateProducts(stores, fn, now = new Date())` — Cambia la lista de productos sin pisar lo que otro haya guardado en el medio (por ejemplo, dos "agotado" desde dos celulares). Lee la lista, aplica fn y guarda solo si sigue igual; si no, vuelve a leer y a aplicar fn. fn(list) modifica la lista; si devuelve { 
- `randomCode()`
- `orderKey(date, code)`
- `tokenOk(guardado, recibido)` — Compara la clave secreta de un pedido sin que el tiempo de respuesta delate cuántas letras coinciden
- `setIndex(stores, code, key, archived)` — El índice "codigos" dice dónde está cada pedido (sirve para el link de seguimiento y para Mercado Pago)
- `findOrder(stores, code)`
- `readLedger(stores, date)`
- `reserveCapacity(stores, cfg, products, date, need, { force = false } = {})` — force = cargar aunque supere el cupo (solo desde el panel, a pedido de quien administra)
- `releaseCapacity(stores, date, need)`
- `pausa(i)`
- `readRange(stores, from, to = "9999-12-31", { archived = true } = {})` — Todos los pedidos (activos y, si se pide, archivados) con fecha dentro de [from, to]. Las claves empiezan con la fecha: se filtra por clave antes de leer cada pedido.
- `buildClients(stores, now = new Date())`
- `saveClientNote(stores, key, note)` — Devuelve false si no pudo guardar porque había demasiada actividad a la vez.
- `takeSlot(limites, key, max)` — Se toma un lugar con escritura condicional: una ráfaga de pedidos a la vez no puede pasar el tope. Devuelve true si había lugar y se tomó. Con demasiada gente a la vez devuelve false (frenar es más seguro que dejar pasar).
- `giveSlot(limites, key)` — Devuelve un lugar tomado (por ejemplo, si el pedido no llegó a crearse): no gasta el tope de la persona.
- `claveIntento(body)`
- `tomarIntento(limites, clave, now = Date.now())` — Toma el intento de forma atómica. Devuelve { tomado: true }, { code } (ya hay un pedido) o { enCurso: true }.
- `anotarIntento(limites, clave, code, now = Date.now())`
- `soltarIntento(limites, clave)`
- `OCUPADO` — El ciclo de vida (crear, cobrar, mover, cancelar, vencer, revivir) está en pedido.mjs; acá solo se lee y se guarda en bruto.
- `INTENTO_RE` — La tienda manda una clave por cada intento de compra. Si el mismo pedido llega otra vez (se cortó internet, doble toque), se devuelve el que ya se creó en lugar de crear otro. La clave se guarda junto con lo pedido: si algo cambia, es otro pedido.
- También exporta: `CODE_RE`, `TOKEN_RE`, `KEY_RE`, `CLIENT_WINDOW_DAYS`, `RECONTACT_AFTER_DAYS`, `INTENTO_VENCE_MS`.

#### `netlify/lib/geo.mjs`

Ubicar una dirección en el mapa con OpenStreetMap (Nominatim). Gratis y sin clave. Reglas de uso de Nominatim: identificarse con User-Agent, poco volumen y sin repetir consultas (por eso se guarda cada respuesta). Las consultas las hace SIEMPRE el servidor, nunca el navegador.

- `partesDireccion(query)` — Número de puerta que escribió el cliente (el primero de 1 a 5 cifras) y las palabras de la calle que lo anteceden
- `esAproximada(query, row)` — ¿El resultado encontrado es de verdad esa calle y ese número? Si no, la ubicación es aproximada.
- `buscarDireccion(query, { bias = null, fetchFn = fetch, siteUrl = "" } = {})` — Devuelve { lat, lng, label, aprox } o null si no la encuentra. Si el servicio no responde, lanza error. aprox = true cuando no se encontró el número exacto o el nombre de la calle no coincide del todo. bias: { lat, lng } del local; hace que gane la localidad c
- `coordValida(lat, lng)` — Rango de Argentina continental e islas, con margen: rechaza coordenadas inventadas o fuera de lugar
- `redondear(n)`
- `direccionDeCoordenadas(stores, lat, lng, { fetchFn = fetch, siteUrl = "" } = {})` — Dirección de unas coordenadas (para mostrarla). Si el servicio no responde, se devuelve un texto simple: el GPS igual sirve.
- `buscarDireccionGuardada(stores, query, opts = {})` — Igual que buscarDireccion pero recuerda las respuestas (la misma dirección no se vuelve a consultar)

#### `netlify/lib/handler.mjs`

API pública: /api/pedidos (la tienda). Nunca devuelve datos de otros clientes.

- `publicProduct(p)` — Lo que ve el cliente de cada producto (sin datos internos)
- `publicConfig(cfg, products, mp, now = new Date())` — Lo que el navegador necesita para dibujar la tienda. El alias/CBU NO se publica acá: se entrega recién al pedir.
- `publicOrder(found, cfg, now = Date.now())` — Estado de un pedido para su dueño (el link de seguimiento lleva la clave secreta del pedido)
- `createHandler(stores, { mp = null, siteUrl = "", geo = null, reverse = null } = {})`
- `MAX_PER_IP_PER_DAY` — Máximo de pedidos por dispositivo/red en un mismo día (frena a quien quiera llenar los cupos con pedidos falsos)
- `MAX_GEO_PER_IP_PER_DAY` — Consultas al mapa por dispositivo/red y por día (cuidan el servicio gratuito de mapas)

#### `netlify/lib/metrics.mjs`

Métricas simples para el panel, calculadas a partir de los pedidos.

- `computeMetrics(records, dias = 30, now = new Date())`
- `pagosPendientes(records)` — Pedidos esperando un pago que confirma quien administra (transferencias) o que quedó para revisar

#### `netlify/lib/mp.mjs`

Cobro con Mercado Pago (Checkout Pro): el total del pedido o una seña, según Ajustes. Regla de oro: un pago NUNCA se da por bueno por lo que diga un aviso o la URL de retorno. Siempre se consulta a la API de Mercado Pago con nuestra clave privada y se compara estado, moneda, monto y referencia.

- `makeRef(rec)` — La referencia une un pago con UN pedido: código + clave secreta del pedido (nadie puede adivinarla).
- `parseRef(ref)`
- `buildPreference({ cfg, rec, origin, now = Date.now() })`
- `listOrphans(stores)`
- `dismissOrphan(stores, paymentId)`
- `saveOrphan(stores, pay, rec, reason, now)`
- También exporta: `GRACE_MINUTES`, `makeMp`.

#### `netlify/lib/pedido.mjs`

Ciclo de vida de un pedido: nace, se cobra, cambia de estado, se mueve de fecha, se cancela, vence o revive. Todo lo que decide "en qué estado queda un pedido y qué pasa con su cupo" vive acá, para que la tienda, el panel y Mercado Pago no puedan contradecirse. Quien llama no toca el cupo ni la espera de pago (hold): l

- `createOrder(stores, cfg, products, value, { source = "web", now = Date.now(), force = false, pagado = 0 } = {})` — Reserva el cupo, inventa un código único y guarda el pedido. Devuelve { key, rec } o { error, cupo: true }.
- `updateOrder(stores, code, fn)` — Cambia un pedido vivo sin pisar lo que otro haya guardado en el medio (un pago que entra, otra acción del panel). Lee el pedido, aplica fn y guarda solo si sigue igual que cuando se leyó; si no, vuelve a leer y a aplicar fn. fn(rec) modifica rec; si devuelve {
- `discardOrder(stores, key, rec)` — Deshace un pedido recién creado (por ejemplo si no se pudo armar el cobro)
- `cancelOrder(stores, code, reason = "panel", now = Date.now())` — Cancelar desde el panel: reintenta si el pedido cambió justo en ese momento. Devuelve { ok } o { error, status }.
- `rescheduleOrder(stores, cfg, products, code, { date, franja }, { force = false, check } = {})` — Reprogramar desde el panel: reintenta si el pedido cambió justo en ese momento. check(rec) puede devolver { error, status } para cortar (se evalúa con el pedido tal como está en cada intento).
- `startPayment(stores, key, rec, { holdUntil, prefId, payUrl })` — Deja armado el cobro con Mercado Pago: guarda el link y hasta cuándo se espera el pago. Primero se anota la espera y después el pedido: así nunca queda un pendiente que nadie vaya a liberar.
- `changeStatus(stores, code, { estado, cobrado = false }, { now = Date.now(), hoy })` — Devuelven { key, rec } (ya guardado) o { error, status }. hoy = "AAAA-MM-DD" de hoy en Argentina.
- `recordPayment(stores, code, monto, now = Date.now())` — Quien administra registra lo cobrado: la seña/adelanto, el total o nada.
- `releaseExpired(stores, now = Date.now())` — Cancela los pedidos con pago pendiente que ya vencieron y libera su cupo. Se llama cada vez que alguien mira la disponibilidad.
- `applyPayment(stores, pay, now = Date.now())` — Aplica un pago YA CONSULTADO a la API. Devuelve { outcome }: confirmed | already | review | refunded | pending | failed | revived | orphan | ignored Leer el pedido, decidir y guardarlo no es una sola operación: dos avisos que llegan a la vez podrían leer "sin 

#### `netlify/lib/reminders.mjs`

Aviso diario por correo para quien administra: "esto es lo que hay que preparar y entregar mañana". A los clientes se les escribe por WhatsApp desde el panel con un toque; el sistema no les escribe por su cuenta.

- `arHour(now = new Date())`
- `pedidosDe(rows, date)` — Pedidos vivos de un día (sin cancelados), por franja
- `buildReminderEmail({ cfg, date, pedidos, panelUrl = "", prueba = false })`
- `runDailyReminder(stores, { mailer, siteUrl = "", now = new Date() } = {})` — Corre cada hora (tarea programada). Manda como mucho un correo por día, pasada la hora elegida en Ajustes.

#### `netlify/lib/stores.mjs`

Los almacenes de Netlify Blobs que usa la app.

- `makeStores(getStore)` — Los almacenes de Netlify Blobs que usa la app.

### Reglas que comparten la web y el servidor

#### `public/shared/negocio.mjs`

ESTE ES EL ÚNICO ARCHIVO QUE HAY QUE EDITAR PARA PERSONALIZAR TU NEGOCIO - Cambiá solo lo que está entre comillas "..." o los números. - No pongas claves ni contraseñas acá: este archivo es público. - Casi todo se puede cambiar después desde el panel (Productos y Ajustes), salvo el nombre que se ve al compartir el link

- `WHATSAPP_DE_EJEMPLO` — Si el WhatsApp sigue siendo el de ejemplo, el panel te avisa.
- También exporta: `NEGOCIO`.

#### `public/shared/rules.mjs`

Reglas del negocio compartidas entre el navegador y el servidor (funciones de Netlify). El servidor es siempre la autoridad: el navegador usa estas reglas solo para mostrar y avisar rápido. Los valores editables viven en la configuración (panel → Ajustes) y en los productos (panel → Productos).

- `isId(v)`
- `int(v, min, max, fallback)`
- `text(v, max)` — Texto de una línea: sin caracteres de control ni < >
- `longText(v, max)` — Texto de varias líneas (política, notas): conserva los saltos de línea
- `randomId(prefix = "", n = 8)`
- `money(n)`
- `pad(n)`
- `todayAR(now = new Date())`
- `parseKey(k)`
- `addDays(key, n)`
- `dowOf(key)`
- `atMs(key, time)`
- `isDateKey(s)`
- `waDigits(phone)` — Devuelve los dígitos listos para wa.me (Argentina: celulares con 549).
- `normalizeConfig(raw, { strict = false, now = new Date() } = {})` — Devuelve { config, errors }. Con `strict` los datos inválidos generan errores en vez de corregirse en silencio.
- `normalizeProduct(raw, { strict = false } = {})` — Devuelve { product, errors }
- `normalizeProducts(list)`
- `dayClosed(cfg, date)` — Disponibilidad: fechas, franjas y productos
- `cutoffMs(cfg, date, dias)` — Momento límite para pedir algo que se entrega `date`, con `dias` de anticipación
- `productLead(cfg, p)`
- `orderDays(cfg, now = new Date())` — Días en que se puede recibir un pedido (con al menos la anticipación general)
- `franjasQueAplican(cfg, date, modo)` — Franjas que corresponden a un día y a un modo ("retiro" o "envio"), sin mirar la hora. Es la única regla de "qué franja va qué día": la usan la tienda, el servidor y el panel (también al cargar o reprogramar un pedido a mano).
- `franjasDelDia(cfg, date, modo, now = new Date())` — Lo mismo, pero las que ya empezaron no se ofrecen
- `productBlock(cfg, p, date, now = new Date())` — ¿Se puede pedir este producto para esa fecha? Devuelve null si sí, o el motivo.
- `unitPrice(p, chosen)` — Precios
- `kmTxt(km)`
- `distanciaKm(a, b)`
- `tramoPara(envio, km)`
- `envioMaxKm(envio)`
- `enviaPorBarrio(envio)` — ¿El envío se cobra por barrio (lista del vendedor) en vez de por distancia?
- `envioPorKm(envio, km)` — Lo que se responde al medir una distancia: cuánto es, si llegamos y cuánto cuesta (una sola forma para la tienda y el panel)
- `zonaDeEnvio(envio, { barrio, km, porGps = false } = {})` — A dónde y a qué precio se envía: la única cuenta de «barrio o distancia → zona». La usan el servidor (para cobrar), la tienda y el panel (para mostrar el total), así nunca difieren. Devuelve { zona } o { error } con el motivo en palabras para el cliente.
- `shippingCost(zona, subtotal)`
- `exigeSena(cfg, modo, total)` — ¿Este pedido exige seña? Solo si ese tipo de pedido (retiro o envío) la pide y el total llega al monto mínimo (desde = 0: siempre)
- `efectivoOfrecido(cfg, modo, total)` — ¿Se ofrece pagar en efectivo en este pedido? Si exige seña, no: alcanzaría con elegirlo para saltearla
- `upfront(cfg, metodo, total, modo)` — Cuánto se cobra al hacer el pedido según el medio de pago (en efectivo no se cobra nada al pedir)
- `resumenPedido(cfg, { modo, subtotal, zona = null, metodo = null })` — Lo que decide la pantalla de confirmar, calculado en un solo lugar (y probado): envío, total, formas de pago que se ofrecen, cuánto se paga ahora y cuánto al recibir. `cfg` es la configuración pública de la tienda (la que baja del servidor). El servidor igual 
- `metodosActivos(cfg, mpReady = true, modo, total)` — Medios de pago que ve el cliente (Mercado Pago solo si además está conectado). Con `modo` y `total` se tiene en cuenta ese pedido; sin ellos, es la lista general (efectivo si algún tipo de pedido lo permite)
- `modosSinPago(cfg, mpReady)` — Tipos de pedido activos que, con lo que está conectado hoy, se quedan sin ninguna forma de pago (para avisar al vendedor). Se prueba con un pedido mínimo y con uno enorme, porque la seña desde un monto cambia las opciones según el total
- `modosActivos(cfg)`
- `direccionCompleta(d)`
- `validateOrder(b, cfg, products, { now = new Date(), mpReady = true, manual = false, km = null, porGps = false } = {})` — Validación de un pedido (el servidor es la autoridad; el navegador solo avisa rápido)
- `emptyLedger()` — Cupos: un "libro" por día con lo ya comprometido { pedidos: n, franjas: { idFranja: n }, productos: { idProducto: unidades } }
- `capacityError(cfg, products, ledger, need)` — ¿Entra este pedido en los cupos? Devuelve null si entra, o el motivo.
- `applyToLedger(ledger, need, sign = 1)` — Suma (sign = 1) o resta (sign = -1) un pedido al libro del día
- `remaining(cfg, products, ledger, date)` — Lo que queda libre en un día (lo que ve el cliente; null = sin límite)
- `needOf(order)`
- `unitsOf(items)`
- `produccion(orders)` — Producción: cuánto hay que preparar de cada cosa para un día (panel y correo diario)
- `itemText(i)` — Texto de un ítem: "2× Torta (Chocolate · Grande)"
- `saldoDe(o)`
- `PAGAR_EFECTIVO` — Pagar en efectivo según el tipo de pedido, y cómo se llama cada tipo
- `DEFAULT_CONFIG` — Configuración
- `DEFAULT_PRODUCTS` — Productos
- `MSG_DIRECCION` — ¿La dirección de entrega tiene una calle y un número? Para lugares sin numeración sirve «s/n». Es una revisión mínima: no confirma que la dirección exista, solo que no esté vacía ni sea puro texto suelto.
- También exporta: `TZ`, `TZ_OFFSET`, `STATUSES`, `STATUS_LABEL`, `METODO_LABEL`, `TIPO_PEDIDO`, `MODO_LABEL`, `ID_RE`.

#### `public/shared/ubicacion.mjs`

Pedir la ubicación al celular SIN quedarse con la primera lectura. El problema que resuelve: con el GPS apagado (o recién prendido) el celular contesta enseguida con una ubicación "aproximada" calculada por antenas o wifi, a veces a varios kilómetros. El navegador la entrega como si fuera buena y la tienda medía la dis

- `medirUbicacion({…)` — Devuelve una promesa con { lat, lng, precision } (precision en metros) o rechaza con un error cuyo `code` es: "sin_soporte" | "permiso" | "no_disponible" | "imprecisa" (trae `precision`). onProgreso(metros) se llama cada vez que mejora la lectura, para mostrar
- `metros(m)`
- `mensajeUbicacion(e, { escribir = "Podés escribir la dirección." } = {})` — Texto para el cliente según qué falló
- También exporta: `PRECISION_BUENA`, `PRECISION_MAXIMA`, `ESPERA_MS`, `FRESCURA_MS`.

### Web del cliente

#### `public/js/tienda.js`

Tienda pública: elegir cómo y cuándo recibir, armar el carrito, confirmar y seguir el pedido. El servidor vuelve a validar y calcular todo: esto solo sirve para mostrar y avisar rápido.


### Panel: base

#### `public/admin/js/api.js`

Todas las llamadas al servidor del panel. Si la sesión venció, vuelve al login.

- También exporta: `api`.

#### `public/admin/js/main.js`


#### `public/admin/js/messages.js`

Mensajes de WhatsApp listos para enviar. Quien atiende los ve armados y toca "Enviar": no escribe nada a mano.

- `waUrl(phone, text)`
- También exporta: `mensajes`.

#### `public/admin/js/ui.js`

Piezas del panel. Las comunes (h, ventanas, avisos) están en core/dom.js.

- `chip(status)`
- `pagoChip(o)` — Estado del cobro de un pedido, en una etiqueta
- `metodoTxt(m)`
- `itemsTxt(o)`
- `emptyState(text, action)`
- `tile(valor, etiqueta, nota, alerta)`
- `pctText(n)`
- También exporta: `h`, `fill`, `openDialog`, `toast`, `fechaCorta`, `fechaLarga`, `franjaTxt`, `icon`, `copiar`, `DN`, `MN`.

### Panel: pantallas

#### `public/admin/js/views/ajustes.js`

Ajustes: tienda abierta/cerrada, días y horarios, retiro y envío, cobros, condiciones y aviso diario.

- `render(root, ctx)`

#### `public/admin/js/views/clientes.js`

Clientes: armado con los pedidos del último año, agrupado por número de WhatsApp.

- `render(root)`

#### `public/admin/js/views/inicio.js`

Inicio: lo urgente primero (pagos por revisar, pedidos de hoy y de mañana) y cómo viene el negocio.

- `render(root, ctx)`

#### `public/admin/js/views/pedido-dialog.js`

Ventana de un pedido: todo lo que se puede hacer con él, en un solo lugar.

- `openPedido(o, { cfg, onChange })`

#### `public/admin/js/views/pedido-item.js`

- `pedidoItem(o, onOpen, { fecha = "" } = {})` — Fila de un pedido en las listas (toca para abrir)

#### `public/admin/js/views/pedido-nuevo.js`

Cargar un pedido a mano (lo que entra por WhatsApp, teléfono o en el local).

- `openNuevoPedido({ cfg, productos, date = todayAR(), onDone })`

#### `public/admin/js/views/pedidos.js`

Pedidos: tira de días, lista por franja horaria, búsqueda por código y carga manual.

- `render(root, ctx)`

#### `public/admin/js/views/produccion.js`

Producción: cuánto hay que preparar de cada cosa en un día, dedicatorias y recorrido de envíos. Se puede imprimir.

- `render(root, ctx)`

#### `public/admin/js/views/productos.js`

Productos: alta, edición con foto, opciones (sabor, tamaño…), cupo por día, días y temporada. "Agotado hoy" con un toque.

- `render(root, ctx)`

<!-- AUTO:FIN -->
