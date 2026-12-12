// Reintentos: el mismo pedido que llega dos veces (se cortó internet, doble toque) no se duplica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler, MAX_PER_IP_PER_DAY } from "../netlify/lib/handler.mjs";
import { cancelOrder } from "../netlify/lib/pedido.mjs";
import { claveIntento, readLedger } from "../netlify/lib/data.mjs";
import { normalizeConfig, orderDays } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed } from "./helpers.mjs";

const FUT = orderDays(normalizeConfig(CONFIG).config).at(-1);
const ID = "0123456789abcdef0123456789abcdef";

async function setup({ cfg = {}, mp = null } = {}) {
  const stores = fakeStores();
  await seed(stores, cfg);
  const h = createHandler(stores, { mp });
  const post = async (body, ip = "1.1.1.1") => {
    const r = await h(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify(body) }), { ip });
    return { status: r.status, body: await r.json() };
  };
  return { stores, post };
}
const pedido = (extra = {}) => ({
  modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "efectivo",
  items: [{ pid: "pmedia01", qty: 1 }], intento: ID, ...extra,
});
const cuantos = async (stores) => (await stores.pedidos.list()).blobs.length;

test("reintentar el mismo pedido devuelve el que ya estaba", async () => {
  const { stores, post } = await setup();
  const a = await post(pedido()), b = await post(pedido());
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.body.ref, a.body.ref);
  assert.equal(await cuantos(stores), 1);
  assert.equal((await readLedger(stores, FUT)).pedidos, 1);
});

test("dos envíos a la vez crean un solo pedido", async () => {
  const { stores, post } = await setup();
  const rs = await Promise.all([post(pedido()), post(pedido())]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 503]);
  assert.equal(await cuantos(stores), 1);
  assert.equal((await post(pedido())).status, 201);
  assert.equal(await cuantos(stores), 1);
});

test("los reintentos no gastan el tope diario", async () => {
  const { post } = await setup();
  for (let i = 0; i < MAX_PER_IP_PER_DAY + 2; i++) assert.equal((await post(pedido())).status, 201);
});

test("si algo cambia, o la tienda no manda clave, es un pedido nuevo", async () => {
  const { stores, post } = await setup();
  await post(pedido());
  await post(pedido({ items: [{ pid: "pmedia01", qty: 2 }] }));
  await post(pedido({ intento: "f".repeat(32) }));
  await post(pedido({ intento: undefined }));
  await post(pedido({ intento: undefined }));
  assert.equal(await cuantos(stores), 5);
});

test("un pedido rechazado no bloquea el reintento", async () => {
  const { stores, post } = await setup({ cfg: { abierto: false } });
  assert.equal((await post(pedido())).status, 400);
  await seed(stores);
  assert.equal((await post(pedido())).status, 201);
});

test("si el pedido se canceló, el mismo intento crea uno nuevo", async () => {
  const { stores, post } = await setup();
  const a = await post(pedido());
  await cancelOrder(stores, a.body.pedido.code);
  const b = await post(pedido());
  assert.equal(b.status, 201);
  assert.notEqual(b.body.ref, a.body.ref);
});

test("un intento cortado a la mitad se puede volver a tomar", async () => {
  const { stores, post } = await setup();
  await stores.limites.setJSON(claveIntento(pedido()), { at: Date.now() - 120000 });
  assert.equal((await post(pedido())).status, 201);
});

test("con Mercado Pago, el reintento devuelve el mismo link de pago", async () => {
  let cobros = 0;
  const mp = { configured: true, async createPreference() { cobros++; return { id: "p", url: "https://www.mercadopago.com.ar/x" }; }, async getPayment() { return null; } };
  const { stores, post } = await setup({ cfg: { pago: { ...CONFIG.pago, mp: { enabled: true } } }, mp });
  const a = await post(pedido({ metodo: "mercadopago" })), b = await post(pedido({ metodo: "mercadopago" }));
  assert.equal(a.status, 201);
  assert.equal(b.body.pay.url, a.body.pay.url);
  assert.equal(cobros, 1);
  assert.equal(await cuantos(stores), 1);
});
