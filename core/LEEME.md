# core/ — código común a todas las plantillas

Esta carpeta es **igual en todas las plantillas** (pedidos, ropa, turnos, alquileres y clases).
Tiene lo que no depende del tipo de negocio: respuestas HTTP, mails, ingreso al panel (sesión y bloqueo), segundo paso (2FA) y todo lo de Mercado Pago que no es propio de cada negocio (conexión de la cuenta y aviso de pagos).

- **No la edites dentro de un negocio.** Si hay que arreglar algo, se arregla acá y se copia la carpeta completa `core/` a las demás plantillas.
- Los archivos de esta carpeta no importan nada propio de cada negocio: eso se les pasa como parámetro
  (por ejemplo `createWebhookHandler(stores, { mp, applyPayment })`).
- **Única excepción:** leen el nombre de la plantilla de `../app.mjs` (una línea, `APP_ID`). Ese archivo está **fuera** de `core/`, así que al copiar `core/` no se pisa. Cada plantilla tiene el suyo.
- Los tests de esta carpeta están en `core/test/` y corren con `npm test`.

Contenido: `http.mjs`, `mail.mjs`, `totp.mjs`, `auth.mjs`, `mp-client.mjs`, `mp-oauth.mjs`, `mp-webhook.mjs`.
