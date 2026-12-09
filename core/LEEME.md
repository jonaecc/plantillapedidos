# core/ — código común a todas las plantillas

Esta carpeta es **igual en todas las plantillas** (pedidos, ropa, turnos, alquileres y clases).
Tiene lo que no depende del tipo de negocio: respuestas HTTP, mails, ingreso al panel (sesión y bloqueo, y su pantalla), segundo paso (2FA), fotos, armado de la web en cada deploy y todo lo de Mercado Pago que no es propio de cada negocio (conexión de la cuenta y aviso de pagos).

- **No la edites dentro de un negocio.** Si hay que arreglar algo, se arregla acá y se copia la carpeta completa `core/` a las demás plantillas.
- Los archivos de esta carpeta no importan nada propio de cada negocio: eso se les pasa como parámetro
  (por ejemplo `createWebhookHandler(stores, { mp, applyPayment })`).
- **Única excepción:** leen el nombre de la plantilla de `../app.mjs` (una línea, `APP_ID`). Ese archivo está **fuera** de `core/`, así que al copiar `core/` no se pisa. Cada plantilla tiene el suyo.
- Los tests de esta carpeta están en `core/test/` y corren con `npm test`. Uno de ellos (`core-aislado`) falla si un archivo de `core/` o de `public/core/` importa algo propio de un negocio.
- La pantalla de ingreso (`public/admin/login.html`) es de cada plantilla (tiene su texto de bienvenida); carga `public/core/login.js` y le dice quién es con `data-app`.

Contenido:
- `core/`: `http.mjs`, `mail.mjs`, `totp.mjs`, `auth.mjs`, `fotos.mjs`, `mp-client.mjs`, `mp-oauth.mjs`, `mp-webhook.mjs`, `personalizar.mjs` (arma `dist/` en cada deploy).
- `public/core/` (lo que corre en el navegador; tiene que estar dentro de `public/` para que la web pueda cargarlo): `login.js` (pantalla de ingreso) y `dom.js` (ayudas para armar pantallas).

Nota: turnos todavía no usa `fotos.mjs` ni `dom.js`; los tiene igual para que la carpeta sea idéntica en todas.
