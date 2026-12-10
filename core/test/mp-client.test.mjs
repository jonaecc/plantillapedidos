// Cliente de la API de Mercado Pago: solo habla con la API, no sabe de pedidos, turnos ni reservas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMp } from "../mp-client.mjs";

const TOKEN = "APP_USR-token-de-prueba-123456";
const respuesta = (status, body) => async (url, opts) => ({ status, ok: status >= 200 && status < 300, text: async () => (body === undefined ? "" : JSON.stringify(body)), url, opts });

test("sin token (o muy corto) queda sin configurar", () => {
  assert.equal(makeMp("").configured, false);
  assert.equal(makeMp("corto").configured, false);
  assert.equal(makeMp(TOKEN).configured, true);
});

test("createPreference manda la clave en el encabezado y devuelve id y link; si falla, lanza", async () => {
  let visto;
  const mp = makeMp(TOKEN, async (url, opts) => { visto = { url, opts }; return respuesta(201, { id: "p1", init_point: "https://mp/pagar" })(url, opts); });
  assert.deepEqual(await mp.createPreference({ items: [] }), { id: "p1", url: "https://mp/pagar" });
  assert.equal(visto.url, "https://api.mercadopago.com/checkout/preferences");
  assert.equal(visto.opts.method, "POST");
  assert.equal(visto.opts.headers.authorization, `Bearer ${TOKEN}`);
  await assert.rejects(makeMp(TOKEN, respuesta(500, {})).createPreference({}), /mp_preference_500/);
  await assert.rejects(makeMp(TOKEN, respuesta(201, { id: "x" })).createPreference({}), /mp_preference_201/, "sin link no sirve");
});

test("getPayment: devuelve el pago; 404 y 400 son 'no existe'; cualquier otro error lanza (así el aviso se reintenta)", async () => {
  assert.deepEqual(await makeMp(TOKEN, respuesta(200, { id: 5, status: "approved" })).getPayment("5"), { id: 5, status: "approved" });
  assert.equal(await makeMp(TOKEN, respuesta(404, {})).getPayment("5"), null);
  assert.equal(await makeMp(TOKEN, respuesta(400, {})).getPayment("5"), null);
  await assert.rejects(makeMp(TOKEN, respuesta(503, {})).getPayment("5"), /mp_payment_503/);
  let url;
  await makeMp(TOKEN, async (u) => { url = u; return respuesta(200, {})(u); }).getPayment("a/b");
  assert.equal(url, "https://api.mercadopago.com/v1/payments/a%2Fb", "el id se escapa");
});

test("una respuesta sin cuerpo no rompe", async () => {
  assert.equal(await makeMp(TOKEN, respuesta(404, undefined)).getPayment("5"), null);
});
