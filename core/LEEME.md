# core/ — código común a todas las plantillas

Esta carpeta es **igual en todas las plantillas** (pedidos, ropa, turnos, alquileres y clases).
Tiene lo que no depende del tipo de negocio: manejo de respuestas HTTP, mails, segundo paso (2FA) y aviso de pagos de Mercado Pago.

- **No la edites dentro de un negocio.** Si hay que arreglar algo, se arregla acá y se copia la carpeta completa `core/` a las demás plantillas.
- Los archivos de esta carpeta no importan nada de afuera: lo propio de cada plantilla se les pasa como parámetro
  (por ejemplo `createWebhookHandler(stores, { mp, applyPayment })`).
- Los tests de esta carpeta están en `core/test/` y corren con `npm test`.

Contenido: `http.mjs`, `mail.mjs`, `totp.mjs`, `mp-webhook.mjs`.
