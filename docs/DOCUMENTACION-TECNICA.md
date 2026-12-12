# Documentación técnica · Tienda de pedidos con fecha de retiro

> Para cambiar el diseño o agregar funciones sin romper nada, empezá por [`MAPA-DEL-PROYECTO.md`](MAPA-DEL-PROYECTO.md).

Página pública donde el cliente arma su pedido, elige **retiro o envío**, **día** y **franja horaria**, y paga con Mercado Pago, transferencia o al retirar. Incluye un panel privado para el negocio: pedidos por día, producción, productos con fotos, clientes, cobros y avisos por WhatsApp. Todo se guarda en el servidor (Netlify Blobs) y los cupos se descuentan de forma atómica, así que **nunca se vende más de lo que se puede preparar**.

## Estructura

```
public/
  index.html            tienda pública
  css/                  tokens.css (se genera solo), base.css, tienda.css (tienda), admin.css (panel)
  js/tienda.js          lógica de la tienda (carrito, entrega, checkout, seguimiento del pedido)
  shared/negocio.mjs    LOS DATOS INICIALES DE TU NEGOCIO (único archivo a editar)
  shared/rules.mjs      reglas compartidas: fechas, franjas, cupos, precios, seña, validación (navegador y servidor)
  core/                 login del panel y ayudas para armar pantallas (común a todas las plantillas; ver core/LEEME.md)
  admin/
    login.html          ingreso con clave
    index.html          panel (carga una sección por pantalla)
    js/                 main (rutas), api, ui, messages (textos de WhatsApp)
    js/views/           inicio, pedidos, producción, productos, clientes, ajustes, ventanas de pedido y pedido nuevo
netlify/
  functions/pedidos.mjs     API pública: /api/pedidos
  functions/admin.mjs       API del panel: /api/admin/*
  functions/fotos.mjs       fotos de productos: /fotos/:id
  functions/mp-webhook.mjs  aviso de pagos de Mercado Pago: /api/mp/webhook
  functions/mp-oauth.mjs    vuelta de Mercado Pago al conectar una cuenta: /api/mp/oauth/callback
  functions/recordatorio-diario.mjs  correo diario con los pedidos de mañana
  lib/                  handler (tienda), admin-handler, data (lectura de pedidos, cupos, clientes),
                        pedido (ciclo de vida del pedido: crear, cobrar, cambiar de estado, mover, cancelar, vencer, revivir),
                        mp (referencia, preferencia de cobro, pagos huérfanos), metrics, reminders, stores
core/                 código común a todas las plantillas (ver core/LEEME.md): http, mail, totp (segundo paso), auth (sesión y bloqueo), mp-client, mp-oauth, mp-webhook, fotos y personalizar
app.mjs               nombre interno de la plantilla (lo lee core/; no se cambia)
test/                   pruebas automáticas (npm test)
netlify.toml            configuración y cabeceras de seguridad
```

## La tienda (lo que ve el cliente)

1. **Entrega:** retiro en el local o envío (si está activado). En el envío el vendedor elige en Ajustes cómo se cobra: **por barrio** (el cliente elige su barrio de una lista y el costo sale de ese barrio) o **por distancia** (el cliente escribe su dirección, se mide la distancia en línea recta desde el local con OpenStreetMap y el costo sale del tramo de kilómetros que le toca). En los dos casos el cliente escribe su dirección con calle y número (o «s/n») y, si corresponde, piso/depto. Puede haber envío gratis desde cierto monto.
2. **Día:** solo aparecen días abiertos, dentro de los días de anticipación y antes de la **hora límite** (por ejemplo, "para mañana, hasta hoy a las 20"). Los días cerrados, feriados y completos se muestran deshabilitados.
3. **Franja:** horarios de retiro o envío de ese día, con aviso de "Quedan N" cuando falta poco y "Completo" cuando no hay lugar. Cada franja puede ser solo de retiro, solo de envío o de ambos, y valer solo algunos días.
4. **Productos:** por categoría, con foto, descripción, precio, opciones (por ejemplo tamaño o sabor, con recargo) y dedicatoria opcional. Un producto deja de ofrecerse si ese día no se vende, si está fuera de temporada, si necesita más días de anticipación, si se marcó *Agotado* o si ya se llegó a su cupo del día.
5. **Checkout:** datos, dirección (si es envío), forma de pago, condiciones del negocio y resumen con lo que se paga ahora y lo que se paga al retirar.
6. **Seguimiento:** al terminar, el cliente recibe un **código** (por ejemplo `K7M2QX`) y un link privado al estado del pedido (*Falta el pago, Confirmado, Listo, Entregado, Cancelado*, y avisos si venció el tiempo para pagar o si el pago está en revisión). La tienda recuerda sus últimos pedidos en ese celular.

El carrito y los datos del cliente se guardan en su navegador para que no pierda nada si cierra la página.

## Qué hace el panel

- **Inicio:** avisos (WhatsApp de ejemplo, tienda pausada, pagos para devolver), transferencias por confirmar, pedidos de días pasados sin cerrar, pedidos de hoy, pedidos de mañana con botón *Recordar*, y métricas de 7, 30 o 90 días (ventas, ticket promedio, clientes nuevos y recurrentes, no retirados, lo más pedido, días de la semana).
- **Pedidos:** franja de días con la cantidad de pedidos, lista agrupada por horario, búsqueda por código, pedidos cancelados y **+ Nuevo pedido** (para pedidos por teléfono o en el local; se puede pasar por encima del cupo con confirmación). Cada pedido se abre para:
  - registrar el cobro (seña, total o transferencia recibida),
  - cambiar el estado (*Confirmado → Listo → Entregado*, o *No lo retiró*),
  - mandar WhatsApp con el mensaje armado (confirmado, listo, en camino, recordatorio, datos de pago) y dejarlo marcado como enviado,
  - escribir una nota interna,
  - reprogramar a otro día o franja (respeta cupos, con opción de forzar),
  - cancelar (libera el cupo y ofrece avisar por WhatsApp).
- **Producción:** para un día: cantidad de cada producto con sus variantes, mensajes y dedicatorias, pedidos por franja, envíos (con dirección y WhatsApp) y retiros con lo que falta cobrar. Tiene versión para imprimir.
- **Productos:** alta y edición con foto (se achica en el celular antes de subirla), precio, categoría, descripción, opciones, dedicatoria, cupo por día, máximo por pedido, días de anticipación, días de la semana, temporada (desde/hasta), orden en la tienda y botón *Agotado hoy*.
- **Clientes:** historial por WhatsApp del último año, pedidos, total gastado, notas y filtros de *Frecuentes* y *Para escribirles* (más de 45 días sin pedir).
- **Ajustes:** tienda abierta o pausada (con mensaje), aviso destacado, días que no se entrega, días de anticipación, pedidos máximos por día, hora límite, franjas con cupo, fechas puntuales cerradas (feriados, vacaciones), retiro y envío (por barrio: lista de barrios con su costo; o por distancia: ubicación del local, tramos de kilómetros y costo), cobros, compra mínima, condiciones del pedido y aviso diario por correo.

## Cupos (para no vender de más)

Hay tres topes y se pueden combinar:

| Tope | Dónde se configura | Ejemplo |
|---|---|---|
| Pedidos por día | Ajustes → Días y horarios | 20 pedidos por día |
| Pedidos por franja | Ajustes → cada franja | 8 retiros de 10 a 13 |
| Unidades de un producto por día | Productos → cada producto | 3 tortas por día |

Cada día tiene un registro de lo ya tomado. Al crear, reprogramar o cancelar un pedido, el servidor lo actualiza con una escritura condicional (si dos personas compran a la vez, una reintenta con el dato nuevo). Las pruebas incluyen 10 compras simultáneas con cupo para 3: se venden exactamente 3. La tienda nunca muestra los números de cupo; solo "Quedan N" cuando faltan pocos.

## Cobros

En **Ajustes → Cobros** se eligen los medios para cobrar online (Mercado Pago y/o transferencia) y, **por separado para pedidos de retiro y para envíos**, si se puede pagar en efectivo («Pagar al retirar» / «Pagar al recibir») y si se pide seña.

- **Sin seña**: el cliente paga el total al pedir por Mercado Pago o transferencia, o en efectivo si ese tipo de pedido lo permite. En efectivo el pedido queda confirmado sin cobrar nada al pedir y se paga al retirar o recibir.
- **Con seña**: se paga un porcentaje al pedir (redondeado a $100, mínimo $100) **solo por Mercado Pago o transferencia**; el pedido queda pendiente hasta que se acredita y el resto se cobra al retirar o recibir (el panel lo muestra como «Falta cobrar»). Si la seña se pide en todos los pedidos de ese tipo, no se ofrece pagar en efectivo, porque alcanzaría con elegirlo para saltearla. El panel desmarca esa opción sola, y una configuración guardada así se corrige al leerla.
- **Seña desde un monto** (opcional): en *Pedir seña solo desde* se indica un monto. Los pedidos de ese tipo por debajo del monto funcionan como sin seña y, desde el monto, se exige seña y el efectivo deja de ofrecerse para ese pedido. Se compara con el total, envío incluido. Con `0` se pide siempre. Sirve, por ejemplo, para un negocio que vende cosas chicas y pedidos grandes por encargo.
- La seña exige tener Mercado Pago o transferencia activados, y cada tipo de pedido activo necesita al menos una forma de pagar.
- Si Mercado Pago se desconecta después de guardar y un tipo de pedido se queda sin ninguna forma de pagar, el **Inicio del panel muestra el aviso «Tus clientes no pueden pagar»** (regla `modosSinPago`), y en la tienda ese pedido muestra un mensaje en lugar de las opciones vacías.
- Hay un test que recorre todas las combinaciones de cobros (medios online, efectivo, seña, monto mínimo, pedido chico o grande, retiro o envío) y comprueba que lo que ofrece la tienda es exactamente lo que acepta el servidor. Si cambiás las reglas de cobro, corré `npm test`.

La configuración vive en `pago.efectivo` (`{ retiro, envio }`) y `pago.sena` (`{ retiro, envio }`, cada una con `enabled`, `percent` y `desde`). El servidor repite todas las comprobaciones, así que no se pueden saltear cambiando lo que manda el navegador. Los pedidos cargados a mano desde el panel no piden seña.

### Mercado Pago (automático)

1. El cliente elige Mercado Pago y toca **Pagar**. El pedido queda guardado (con su cupo reservado) como *Esperando pago* y se lo lleva a Mercado Pago.
2. Cuando paga, Mercado Pago avisa al sistema (webhook) y además el cliente vuelve a la página del pedido. En los dos casos el sistema **consulta el pago a Mercado Pago con tu clave** y, si está aprobado, es en pesos y el monto es exactamente el que correspondía, el pedido pasa solo a *Confirmado*.
3. Si **no paga** en el tiempo configurado (30 minutos por defecto, más 10 de margen), el pedido se cancela solo y el cupo se libera.

Casos cubiertos:

- **Monto distinto:** no se confirma; el pedido queda marcado *Revisar pago* con el detalle.
- **Pago tardío:** si el pedido ya se había cancelado por falta de pago y todavía hay cupo, vuelve confirmado. Si no hay cupo, aparece en Inicio como **Pago para devolver** (con el número de operación) hasta que lo descartes.
- **Pago doble** o pago de un pedido cancelado: también va a *Pagos para devolver*.
- **Pago devuelto o contracargado:** deja de figurar como cobrado y queda para revisar.
- Un pedido esperando el pago de Mercado Pago no se puede reprogramar: esperá el pago o cancelalo.
- El aviso de Mercado Pago puede repetirse o llegar desordenado: cada pago se procesa una sola vez.
- Los medios en efectivo (Rapipago, Pago Fácil) están desactivados en el cobro porque tardan días en acreditarse.

El sistema **nunca confía en lo que dice el aviso ni en la dirección de vuelta**: siempre le vuelve a preguntar a Mercado Pago por el pago (estado, moneda, monto y referencia del pedido). Un aviso falso no puede confirmar nada.

**Cómo conectarlo** (hay dos formas; con una alcanza)

*A. Una aplicación compartida para varios sitios (recomendada si administrás varios negocios)*

1. En Mercado Pago Developers creá **una** aplicación de Checkout Pro.
2. Registrá como **URL de redireccionamiento** la de cada sitio: `https://SITIO/api/mp/oauth/callback` (el panel la muestra en Ajustes → Cobros).
3. Cargá en cada sitio de Netlify `MP_CLIENT_ID` y `MP_CLIENT_SECRET` (en *Keys and secrets*) y volvé a publicar.
4. En cada negocio: **Ajustes → Cobros → Conectar con Mercado Pago**, autorizar, tildar Mercado Pago y guardar.

El token de cada cuenta se guarda cifrado en el servidor de ese sitio (nunca llega al navegador) y se renueva solo antes de vencer. **Desconectar** lo borra. Cada cobro lleva la dirección del aviso de su propio sitio, así que no hace falta configurar webhooks.

*B. Una cuenta propia, sin conexión*

1. En Mercado Pago Developers creá una aplicación de Checkout Pro y copiá el *Access Token* de producción **directo a Netlify** como `MP_ACCESS_TOKEN` (y `SITE_URL` si usás dominio propio). Volvé a publicar.
2. En Ajustes → Cobros tildá Mercado Pago y guardá.

Si hay cuenta conectada (A) y también `MP_ACCESS_TOKEN` (B), se usa la cuenta conectada. Probá con un pedido real de monto chico antes de abrir la tienda.

### Transferencia (manual)

Se cargan alias, CBU/CVU (opcional), titular y una aclaración. El alias **no se publica** en la tienda: el cliente lo ve recién después de hacer el pedido, con botones *Copiar* y *Mandar comprobante por WhatsApp*. Cuando llega la plata, en el panel abrís el pedido y tocás **Recibí la transferencia**. Estos pedidos no se cancelan solos: aparecen en Inicio hasta que los confirmes o canceles.

### Pago al retirar

El pedido queda confirmado sin pago previo y figura *Cobrar $X* en el panel y en Producción.

## Fotos de productos

Se suben desde Productos. El navegador las achica a 1200 px y JPEG antes de subirlas; el servidor acepta solo JPEG, PNG o WebP reales (revisa el contenido, no el nombre) de hasta 900 KB. Se sirven en `/fotos/ID` con caché larga. Al cambiar o quitar la foto, la anterior se borra.

## Aviso diario por correo (opcional)

Cada día, a la hora que elijas, la web te manda **un correo a vos** con los pedidos de mañana: cuánto preparar de cada producto (con sus variantes) y la lista por horario, con lo que falta cobrar. Los recordatorios a los clientes los mandás vos con el botón *Recordar* de Inicio. **La web no envía mensajes de WhatsApp por su cuenta.**

1. Creá una cuenta gratis en [resend.com](https://resend.com) y generá una *API key*.
2. En Netlify cargá `RESEND_API_KEY` y volvé a publicar. Opcional: `MAIL_FROM` (requiere verificar tu dominio en Resend).
3. En **Ajustes → Aviso diario por correo** tildá la casilla, poné tu correo y la hora, y guardá. Con **Enviar correo de prueba** comprobás que llega.

Sin dominio verificado, Resend solo entrega al correo con el que te registraste. La tarea corre cada hora y envía una sola vez por día; Netlify solo ejecuta tareas programadas en el sitio publicado (no en vistas previas). Si mañana no hay pedidos, no se manda nada.

## Publicar en GitHub + Netlify

1. Subí **todo el contenido de esta carpeta** a un repositorio de GitHub.
2. En Netlify: **Add new project → Import a Git repository**. La configuración sale de `netlify.toml` (el deploy corre `node core/personalizar.mjs` y publica la carpeta `dist`).
3. Variables (**Project configuration → Environment variables**, como secretas):
   - `ADMIN_TOKEN` = clave larga y única (mínimo 16 caracteres). Es la clave del panel.
   - `ADMIN_2FA` (opcional, solo emergencias) = `off` apaga el segundo paso si se pierde el celular.
   - `SESSION_SECRET` (opcional) = otro texto largo para firmar las sesiones. Si no está, se usa la clave del panel.
   - `MP_CLIENT_ID` y `MP_CLIENT_SECRET` (aplicación compartida) **o** `MP_ACCESS_TOKEN` (cuenta propia). Ver *Cobros*.
   - `SITE_URL` (opcional) = dirección pública del sitio, si usás dominio propio.
   - `RESEND_API_KEY` y `MAIL_FROM` (opcionales) = aviso diario por correo.
4. Deploy. La tienda queda en `https://TU-SITIO.netlify.app` y el panel en `https://TU-SITIO.netlify.app/admin/`.

> Sin `ADMIN_TOKEN` (o con menos de 16 caracteres) el panel queda bloqueado. La tienda funciona igual.

## Probar en tu compu

```
npm install
npm test
npm run dev
```

Para el panel local definí `ADMIN_TOKEN` (en un archivo `.env` que **no** se sube a GitHub).

## Seguridad incluida

- **Sesión:** cookie `HttpOnly`, `Secure`, `SameSite=Strict`, válida 12 horas y solo enviada a `/api/admin`. Cambiar la clave cierra todas las sesiones.
- **Bloqueo por intentos:** tras 5 claves incorrectas, 15 minutos de bloqueo que se duplican en cada nueva tanda (máximo 24 h), por red/dispositivo. Mensaje de error genérico.
- **Segundo paso con app autenticadora (opcional):** en **Ajustes → Seguridad al ingresar** se activa con Google Authenticator (o similar). Después del login hace falta un código de 6 números que cambia cada 30 segundos (estándar TOTP, `core/totp.mjs`, sin dependencias). Un código no sirve dos veces, los códigos mal escritos cuentan para el bloqueo (por conexión y en total) y activarlo o desactivarlo cierra las demás sesiones abiertas. La clave del segundo paso se guarda en el servidor (almacén `config`, clave `twofa`) y nunca llega al navegador después de activarlo. **Si se pierde el celular:** en Netlify cargá `ADMIN_2FA` = `off`, volvé a publicar y se entra solo con la clave; después se vuelve a activar.
- **Protección CSRF:** los cambios exigen un encabezado propio además de la cookie `SameSite`.
- El servidor recalcula todo: precios, recargos, envío, seña, días, franjas y cupos. Lo que manda el navegador (por ejemplo un precio) no se usa.
- Cupos con escritura atómica: dos compras simultáneas nunca superan el cupo.
- Cambios simultáneos sobre un mismo pedido (dos avisos de pago, un pago y una acción del panel, un vencimiento y un pago, dos cancelaciones) se guardan con escritura condicional: si alguien cambió el pedido en el medio, se vuelve a leer y a decidir. Un pago nunca se pierde ni se cancela por falta de pago si entró a tiempo, y un pedido nunca libera su cupo dos veces. Lo mismo vale para el bloqueo por intentos fallidos del panel, los topes diarios por red y las notas de clientes.
- Cambiar la fecha de un pedido es un movimiento en dos tiempos: primero se marca el pedido como "moviéndose" (escritura condicional) y después se copia, se cambia el índice y se borra el original. Si se corta a la mitad, lo termina el próximo que toque el pedido (igual que una cancelación a medias). Dos clics, o un clic y una cancelación o devolución, nunca dejan dos copias ni un pedido cancelado ocupando cupo.
- Productos: cada cambio (editar, agotado, orden, borrar) relee la lista y guarda con escritura condicional, así dos cambios a la vez se suman. Ajustes: la pantalla manda la "versión" que cargó (`x-version`); si alguien guardó antes, el servidor responde 409 y pide recargar (sin ese encabezado guarda igual que siempre).
- Ingreso al panel: el intento se reserva antes de mirar la clave (una ráfaga no puede probar más claves que el límite) y se devuelve si la clave estaba bien y solo faltaba el código. Cada código de la app autenticadora sirve una sola vez, aunque lleguen dos ingresos juntos.
- Renovación del token de Mercado Pago: antes de renovar se anota el intento con escritura condicional; solo el que lo anota renueva, así dos cobros juntos no pierden el refresh token nuevo.
- El link de seguimiento lleva un código secreto propio; sin él no se ve el pedido. La tienda pública no recibe nombres, teléfonos, alias/CBU ni números de cupo.
- Pagos verificados siempre contra Mercado Pago; un aviso o un link falsos no confirman nada.
- Fotos: solo imágenes reales y con tamaño máximo; se sirven como imagen, nunca como página.
- Todo el texto de clientes se muestra como texto (nunca como HTML) y la CSP bloquea scripts y estilos externos.
- Cabeceras: CSP estricta, anti-clickjacking, HSTS, sin permisos de cámara/ubicación, panel sin indexar y sin caché.
- Las claves de pedido se comparan en tiempo constante, y un precio inválido en el panel se rechaza (no se guarda como $0).
- Campo trampa anti-bots, límite de tamaño en las peticiones, 40 peticiones por minuto por visitante y tope de 5 pedidos por día desde la misma red (se guarda un hash, no la IP). Se cambia con `MAX_PER_IP_PER_DAY` en `netlify/lib/handler.mjs`.
- Fechas en hora de Argentina, sin depender del reloj del celular ni del servidor.

## Límites conocidos

- Una sola persona usa el panel (una clave, sin usuarios).
- Las devoluciones se hacen desde Mercado Pago; el panel te avisa cuáles devolver.
- Mercado Pago (cobro, avisos y conexión de cuentas) está probado con una simulación de su API; falta una prueba con credenciales reales de tu cuenta.
- El correo diario se probó con una simulación de Resend; usá *Enviar correo de prueba* con tu clave real.
- El cliente no puede cancelar ni modificar su pedido solo: te escribe por WhatsApp desde la página del pedido.
- No hay stock de inventario (ingredientes, insumos): los cupos son por día.
- **Envío por barrio (`envio.metodo = "barrios"`):** el vendedor carga en Ajustes → Envío la lista `envio.barrios` (`{ id, n, precio }`, hasta 80, sin nombres repetidos, ordenados por nombre). La tienda muestra un selector de barrio **primero** y después pide dirección y piso/depto. El pedido manda el `id` del barrio (`barrio`); el servidor busca ese barrio en la configuración y cobra **su** precio (nunca el que mande el navegador). No usa mapa, GPS ni consultas externas, así que no depende de ningún servicio. Si el barrio no existe o falta, el pedido se rechaza. Si el negocio cobra por distancia, un `barrio` mandado por el navegador se ignora. Un negocio que ya tenía tramos cargados sigue por distancia hasta que cambie el método; uno nuevo arranca en barrios.
- **Dirección de envío (los dos métodos):** el servidor exige calle y número (o «s/n»; `direccionCompleta` en `rules.mjs`) y lo revisa antes de consultar el mapa. El piso/depto va en un campo aparte (`piso`) y en el pedido queda pegado a la dirección («Mitre 456 · Piso 3, depto B»).
- **Cuentas en un solo lugar (`rules.mjs`):** qué franjas van cada día (`franjasQueAplican`), a qué zona y precio se envía por barrio o por km (`zonaDeEnvio`), la respuesta al medir una distancia (`envioPorKm`) y lo que se ve al confirmar —envío, total, formas de pago, cuánto se paga ahora (`resumenPedido`)—. Las usan la tienda, el servidor y el panel, así que un cambio de regla se hace una sola vez. La tienda no guarda el precio del envío en el celular del cliente: guarda los km y recalcula el precio con la configuración de ese momento. Pruebas: `test/checkout.test.mjs`.
- Los envíos por distancia se cobran por tramos de distancia en línea recta (no por recorrido de calle). La dirección se ubica con OpenStreetMap (gratis, sin claves), a veces es menos precisa en pueblos chicos. El servidor vuelve a calcular la distancia al recibir el pedido y guarda cada consulta 60 días; hay un tope diario de consultas por dispositivo. Si el mapa no responde, el pedido con envío no se toma (retiro sigue andando).
- **Dirección aproximada:** la búsqueda pide varios resultados a OpenStreetMap y elige el que coincide en número y nombre de calle. Si no encuentra el número exacto (o la calle no coincide del todo), la tienda y el panel avisan que la distancia es aproximada (campo `aprox`).
- **Usar mi ubicación (GPS):** en la tienda (`?envioGps=lat,lng`) y en Ajustes → Envío. El navegador le pide permiso al cliente. El servidor acepta solo coordenadas dentro de Argentina, vuelve a medir la distancia desde el local al recibir el pedido (no confía en km ni precio que mande el navegador) y marca el pedido con «· por GPS». La dirección escrita se conserva para el repartidor. Esto necesita `Permissions-Policy: geolocation=(self)` en `netlify.toml`; con `geolocation=()` el navegador bloquea el botón.
  - **Precisión (`public/shared/ubicacion.mjs`):** el navegador entrega enseguida una primera lectura que, con el GPS apagado o recién prendido, sale de antenas o wifi y puede estar a kilómetros. Por eso no se usa `getCurrentPosition`: se escucha al GPS (`watchPosition`) hasta que llegue una lectura de ±50 m o menos (máximo 20 segundos), se ignoran lecturas viejas guardadas por el celular y, si lo mejor conseguido supera ±150 m (±80 m para ubicar el local en Ajustes), **no se usa** y se le pide al cliente que prenda el GPS o escriba la dirección. La tienda muestra la precisión usada. Probado en `test/ubicacion.test.mjs` con un GPS de mentira.
- Clientes y métricas se calculan con el último año de pedidos.

## Próximas etapas sugeridas

1. Cupones de descuento.
2. Que el cliente pueda cancelar o cambiar el día desde su link, hasta cierto plazo.
3. Mejorar la búsqueda de direcciones del envío por distancia (por ejemplo con Georef Argentina o un mapa donde el cliente marque su puerta).
4. Avisos automáticos por WhatsApp (API de WhatsApp Business, se paga por mensaje).
