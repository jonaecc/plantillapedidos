// El aviso de pagos del core no sabe nada de pedidos/turnos/reservas: llama al applyPayment que le pasa cada plantilla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWebhookHandler } from "../mp-webhook.mjs";

const post = (body, qs = "") => new Request("http://x/api/mp/webhook" + qs, { method: "POST", body: JSON.stringify(body) });
const mpCon = (pay) => ({ configured: true, getPayment: async () => pay });

test("sin applyPayment no arranca (error de armado, no de uso)", () => {
  assert.throws(() => createWebhookHandler({}, { mp: mpCon(null) }), /applyPayment/);
});

test("un pago avisado se consulta a Mercado Pago y se entrega al applyPayment de la plantilla", async () => {
  const vistos = [];
  const wh = createWebhookHandler({ s: 1 }, { mp: mpCon({ id: 123, status: "approved" }), applyPayment: async (stores, pay) => { vistos.push([stores, pay]); return { outcome: "paid" }; } });
  const r = await wh(post({ type: "payment", data: { id: "123" } }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, outcome: "paid" });
  assert.deepEqual(vistos, [[{ s: 1 }, { id: 123, status: "approved" }]]);
});

test("avisos que no son de pago, sin id válido o sin cuenta conectada se ignoran sin llamar a applyPayment", async () => {
  let llamadas = 0;
  const applyPayment = async () => { llamadas++; return { outcome: "x" }; };
  const wh = createWebhookHandler({}, { mp: mpCon({ id: 1 }), applyPayment });
  for (const b of [{ type: "merchant_order", data: { id: "123" } }, { type: "payment", data: { id: "abc" } }, {}]) {
    assert.equal((await (await wh(post(b))).json()).ignored, true);
  }
  const sinMp = createWebhookHandler({}, { mp: { configured: false }, applyPayment });
  assert.equal((await (await sinMp(post({ type: "payment", data: { id: "123" } }))).json()).ignored, true);
  assert.equal(llamadas, 0);
});

test("si Mercado Pago no responde devuelve 500 (para que vuelva a avisar); métodos que no son POST dan 405", async () => {
  const wh = createWebhookHandler({}, { mp: { configured: true, getPayment: async () => { throw new Error("caído"); } }, applyPayment: async () => ({}) });
  assert.equal((await wh(post({ type: "payment", data: { id: "123" } }))).status, 500);
  assert.equal((await wh(new Request("http://x/api/mp/webhook"))).status, 405);
  const grande = new Request("http://x/api/mp/webhook", { method: "POST", body: "x".repeat(6000) });
  assert.equal((await wh(grande)).status, 413);
});
