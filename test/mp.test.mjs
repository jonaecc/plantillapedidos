import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../netlify/lib/handler.mjs";
import { createWebhookHandler } from "../netlify/lib/mp-webhook.mjs";
import { applyPayment, buildPreference, GRACE_MINUTES, listOrphans, parseRef, releaseExpired } from "../netlify/lib/mp.mjs";
import { findOrder, readLedger } from "../netlify/lib/data.mjs";
import { normalizeConfig, orderDays } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed } from "./helpers.mjs";

const FUT = orderDays(normalizeConfig(CONFIG).config).at(-1);
const MIN = 60000;

// Mercado Pago falso: arma preferencias y devuelve los pagos que cargue la prueba
function fakeMp({ failPref = false, failGet = false } = {}) {
  const pagos = new Map();
  const prefs = [];
  return {
    configured: true,
    prefs,
    pagos,
    async createPreference(p) {
      if (failPref) throw new Error("mp_preference_500");
      prefs.push(p);
      return { id: "pref-" + prefs.length, url: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-" + prefs.length };
    },
    async getPayment(id) {
      if (failGet) throw new Error("mp_payment_500");
      return pagos.get(String(id)) || null;
    },
  };
}

async function setup(cfg = {}, mpOpts = {}) {
  const stores = fakeStores();
  await seed(stores, { ...cfg, pago: { ...CONFIG.pago, mp: { enabled: true }, ...cfg.pago } });
  const mp = fakeMp(mpOpts);
  const h = createHandler(stores, { mp, siteUrl: "https://tienda.ar" });
  const post = async (extra = {}) => {
    const r = await h(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
      modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "mercadopago",
      items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }], ...extra,
    }) }), { ip: String(Math.random()) });
    return { status: r.status, body: await r.json() };
  };
  const get = async (qs) => (await h(new Request("http://x/api/pedidos?" + qs))).json();
  return { stores, mp, h, post, get };
}
const pago = (ref, extra = {}) => ({ id: 123456, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: ref, ...extra });

test("pedido con Mercado Pago: queda pendiente, guarda el cupo y arma el cobro correcto", async () => {
  const { post, mp, stores } = await setup();
  const r = await post();
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.estado, "pendiente");
  assert.match(r.body.pay.url, /mercadopago/);
  const pref = mp.prefs[0];
  assert.equal(pref.items[0].unit_price, 20000);
  assert.equal(pref.external_reference, r.body.ref);
  assert.equal(pref.notification_url, "https://tienda.ar/api/mp/webhook");
  assert.match(pref.back_urls.success, /^https:\/\/tienda\.ar\/\?pedido=/);
  assert.deepEqual(pref.payment_methods.excluded_payment_types.map((x) => x.id), ["ticket", "atm"]);
  assert.equal((await readLedger(stores, FUT)).productos.ptorta01, 1);
});

test("seña con Mercado Pago: cobra solo el porcentaje", async () => {
  const { post, mp } = await setup({ pago: { adelanto: { modo: "sena", percent: 30 } } });
  const r = await post();
  assert.equal(mp.prefs[0].items[0].unit_price, 6000);
  assert.match(mp.prefs[0].items[0].title, /^Seña/);
  assert.equal(r.body.pedido.pago.adelanto, 6000);
});

test("pagar al retirar con seña obligatoria: cobra la seña por Mercado Pago, confirma al pagar y el resto queda para el retiro", async () => {
  const { post, get, mp, stores } = await setup({ pago: { efectivo: { enabled: true, sena: { enabled: true, percent: 30 } } } });
  const r = await post({ metodo: "efectivo" });
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.estado, "pendiente");
  assert.match(r.body.pay.url, /mercadopago/);
  assert.equal(mp.prefs[0].items[0].unit_price, 6000);
  assert.match(mp.prefs[0].items[0].title, /^Seña/);
  assert.equal(r.body.pedido.pago.adelanto, 6000);
  assert.equal(r.body.pedido.pago.saldo, 20000);
  assert.equal((await readLedger(stores, FUT)).productos.ptorta01, 1);
  // Al acreditarse la seña, el pedido queda confirmado y falta cobrar el resto
  assert.equal((await applyPayment(stores, pago(r.body.ref, { transaction_amount: 6000 }))).outcome, "confirmed");
  const s = await get("pedido=" + encodeURIComponent(r.body.ref));
  assert.equal(s.estado, "confirmado");
  assert.equal(s.pago.pagado, 6000);
  assert.equal(s.pago.saldo, 14000);
});

test("pagar al retirar con seña: si no se paga a tiempo, el pedido se libera como cualquier otro con Mercado Pago", async () => {
  const { post, stores } = await setup({ pago: { efectivo: { enabled: true, sena: { enabled: true, percent: 30 } } } });
  await post({ metodo: "efectivo" });
  await releaseExpired(stores, Date.now() + 60 * MIN);
  assert.deepEqual(await readLedger(stores, FUT), { pedidos: 0, franjas: {}, productos: {} });
});

test("pagar al retirar con seña: sin Mercado Pago conectado la opción no se ofrece ni se acepta", async () => {
  const stores = fakeStores();
  await seed(stores, { pago: { ...CONFIG.pago, mp: { enabled: true }, efectivo: { enabled: true, sena: { enabled: true, percent: 30 } } } });
  const sinMp = createHandler(stores, { mp: null });
  const cfg = await (await sinMp(new Request("http://x/api/pedidos?config"))).json();
  assert.deepEqual(cfg.metodos, ["transferencia"]);
  const r = await sinMp(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
    modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "efectivo",
    items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }],
  }) }), { ip: "1.2.3.4" });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /forma de pago/);
  assert.deepEqual(await readLedger(stores, FUT), { pedidos: 0, franjas: {}, productos: {} });
});

test("si Mercado Pago falla al armar el cobro, el pedido se deshace y el cupo se libera", async () => {
  const { post, stores } = await setup({}, { failPref: true });
  const r = await post();
  assert.equal(r.status, 502);
  assert.equal((await stores.pedidos.list()).blobs.length, 0);
  assert.deepEqual(await readLedger(stores, FUT), { pedidos: 0, franjas: {}, productos: {} });
});

test("pago aprobado con monto correcto: confirma el pedido (y es idempotente)", async () => {
  const { post, stores } = await setup();
  const { body } = await post();
  const p = pago(body.ref);
  assert.equal((await applyPayment(stores, p)).outcome, "confirmed");
  assert.equal((await applyPayment(stores, p)).outcome, "already");
  const { rec } = await findOrder(stores, parseRef(body.ref).code);
  assert.equal(rec.status, "confirmado");
  assert.equal(rec.pago.pagado, 20000);
  assert.equal(rec.pago.paymentId, "123456");
  assert.equal((await stores.limites.list({ prefix: "hold_" })).blobs.length, 0);
});

test("pago con otro monto, otra moneda o clave secreta incorrecta: no confirma", async () => {
  const { post, stores } = await setup();
  const { body } = await post();
  assert.equal((await applyPayment(stores, pago(body.ref, { transaction_amount: 100 }))).outcome, "review");
  const { rec } = await findOrder(stores, parseRef(body.ref).code);
  assert.equal(rec.status, "pendiente");
  assert.equal(rec.pago.review.reason, "monto");
  const [code] = body.ref.split(".");
  assert.equal((await applyPayment(stores, pago(code + ".bbbbbbbbbbbbbbbb", { id: 999 }))).outcome, "orphan");
  assert.equal((await applyPayment(stores, pago("basura"))).outcome, "ignored");
  assert.equal((await applyPayment(stores, pago(body.ref, { status: "rejected", id: 5 }))).outcome, "failed");
  assert.equal((await applyPayment(stores, pago(body.ref, { status: "in_process", id: 6 }))).outcome, "pending");
});

test("devolución: el pedido vuelve a quedar sin pagar y marcado para revisar", async () => {
  const { post, stores } = await setup();
  const { body } = await post();
  await applyPayment(stores, pago(body.ref));
  assert.equal((await applyPayment(stores, pago(body.ref, { status: "refunded" }))).outcome, "refunded");
  const { rec } = await findOrder(stores, parseRef(body.ref).code);
  assert.equal(rec.pago.paid, false);
  assert.equal(rec.pago.review.reason, "devuelto");
});

test("segundo pago aprobado para el mismo pedido: queda en la lista para devolver", async () => {
  const { post, stores } = await setup();
  const { body } = await post();
  await applyPayment(stores, pago(body.ref));
  assert.equal((await applyPayment(stores, pago(body.ref, { id: 777 }))).outcome, "orphan");
  assert.equal((await listOrphans(stores))[0].reason, "pago_doble");
});

test("sin pago a tiempo: se cancela solo, libera el cupo y si paga tarde vuelve (si hay cupo)", async () => {
  const { post, stores } = await setup();
  const { body } = await post();
  const code = parseRef(body.ref).code;
  assert.equal(await releaseExpired(stores, Date.now() + 20 * MIN), 0); // todavía dentro de la espera
  assert.equal(await releaseExpired(stores, Date.now() + (30 + GRACE_MINUTES + 1) * MIN), 1);
  const arc = await findOrder(stores, code);
  assert.equal(arc.archived, true);
  assert.equal(arc.rec.cancelReason, "sin_pago");
  assert.equal((await readLedger(stores, FUT)).pedidos, 0);
  assert.equal((await applyPayment(stores, pago(body.ref))).outcome, "revived");
  const back = await findOrder(stores, code);
  assert.equal(back.archived, false);
  assert.equal(back.rec.status, "confirmado");
  assert.equal((await readLedger(stores, FUT)).productos.ptorta01, 1);
});

test("pago tardío sin cupo: no se sobrevende, queda para devolver", async () => {
  const { post, stores } = await setup();
  const { body } = await post({ items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] });
  await releaseExpired(stores, Date.now() + 60 * MIN);
  // mientras tanto, otra persona se lleva las 3 tortas
  const otro = await post({ items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] });
  await applyPayment(stores, pago(otro.body.ref, { id: 1, transaction_amount: 40000 }));
  await post({ metodo: "efectivo" });
  assert.equal((await applyPayment(stores, pago(body.ref, { id: 2, transaction_amount: 40000 }))).outcome, "orphan");
  const o = await listOrphans(stores);
  assert.equal(o[0].reason, "sin_cupo");
  assert.equal((await readLedger(stores, FUT)).productos.ptorta01, 3);
});

test("pantalla de retorno: verifica el pago contra Mercado Pago, nunca por la URL", async () => {
  const { post, get, mp } = await setup();
  const { body } = await post();
  const ref = encodeURIComponent(body.ref);
  // La URL dice "aprobado" pero Mercado Pago no conoce ese pago: sigue pendiente
  assert.equal((await get(`pedido=${ref}&payment_id=555&status=approved`)).estado, "pendiente");
  mp.pagos.set("555", pago(body.ref, { id: 555 }));
  const s = await get(`pedido=${ref}&payment_id=555`);
  assert.equal(s.estado, "confirmado");
  assert.equal(s.pago.payUrl, null);
});

test("webhook: consulta el pago a la API y confirma; ignora avisos raros", async () => {
  const { stores, post, mp } = await setup();
  const { body } = await post();
  const wh = createWebhookHandler(stores, { mp });
  const call = async (b, qs = "") => (await wh(new Request("http://x/api/mp/webhook" + qs, { method: "POST", body: JSON.stringify(b) }))).json();
  assert.equal((await call({ type: "payment", data: { id: "abc" } })).ignored, true);
  assert.equal((await call({ type: "merchant_order", data: { id: "123" } })).ignored, true);
  assert.equal((await call({ type: "payment", data: { id: "999" } })).ignored, true); // pago inexistente
  mp.pagos.set("4242", pago(body.ref, { id: 4242 }));
  assert.equal((await call({}, "?topic=payment&id=4242")).outcome, "confirmed");
  assert.equal((await wh(new Request("http://x/api/mp/webhook"))).status, 405);
  // Mercado Pago caído: 500 para que reintente
  const caido = createWebhookHandler(stores, { mp: fakeMp({ failGet: true }) });
  assert.equal((await caido(new Request("http://x/api/mp/webhook", { method: "POST", body: JSON.stringify({ type: "payment", data: { id: "4242" } }) }))).status, 500);
});

test("buildPreference: el vencimiento coincide con la espera configurada", () => {
  const cfg = normalizeConfig({ ...CONFIG, pago: { ...CONFIG.pago, holdMinutes: 45 } }).config;
  const rec = { code: "ABCDEF", token: "abcdefghijkmnpqr", total: 1000, pago: { adelanto: 1000 } };
  const p = buildPreference({ cfg, rec, origin: "https://t.ar", now: Date.parse("2026-03-02T15:00:00Z") });
  assert.equal(p.expiration_date_from, "2026-03-02T12:00:00.000-03:00");
  assert.equal(p.expiration_date_to, "2026-03-02T12:45:00.000-03:00");
  assert.equal(parseRef(p.external_reference).code, "ABCDEF");
});
