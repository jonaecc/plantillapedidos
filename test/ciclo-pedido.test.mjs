// Red de seguridad del ciclo de vida del pedido: crear, cobrar, cambiar de estado, reprogramar, cancelar, vencer y revivir.
// Solo mira lo que se ve desde afuera (las respuestas del servidor y lo que queda guardado), así que sigue valiendo
// aunque cambie por dentro cómo está organizado el código.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler } from "../netlify/lib/admin-handler.mjs";
import { createHandler } from "../netlify/lib/handler.mjs";
import { listOrphans } from "../netlify/lib/mp.mjs";
import { applyPayment, releaseExpired } from "../netlify/lib/pedido.mjs";
import { findOrder, readLedger } from "../netlify/lib/data.mjs";
import { normalizeConfig, orderDays, todayAR } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed } from "./helpers.mjs";

const PASS = "clave-super-larga-1234";
const MIN = 60000;
const DIAS = orderDays(normalizeConfig(CONFIG).config);
const FUT = DIAS.at(-1), FUT2 = DIAS.at(-2);
const HOY = todayAR();
const MEDIA = [{ pid: "pmedia01", qty: 1 }];
const TORTA = [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }];

function fakeMp() {
  let n = 0;
  return { configured: true, async createPreference() { n++; return { id: "pref-" + n, url: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-" + n }; }, async getPayment() { return null; } };
}

async function setup(cfg = {}) {
  const stores = fakeStores();
  await seed(stores, { ...cfg, pago: { ...CONFIG.pago, mp: { enabled: true } } });
  const pub = createHandler(stores, { mp: fakeMp(), siteUrl: "https://tienda.ar" });
  const admin = createAdminHandler(stores, { adminToken: PASS });
  const call = async (method, route, { body, cookie } = {}) => {
    const r = await admin(new Request("http://x/api/admin/" + route, { method, body: body ? JSON.stringify(body) : undefined, headers: { ...(cookie ? { cookie } : {}), "x-requested-with": "pedidos" } }), { ip: "1.1.1.1" });
    return { status: r.status, body: await r.json() };
  };
  const login = await admin(new Request("http://x/api/admin/login", { method: "POST", body: JSON.stringify({ password: PASS }), headers: { "x-requested-with": "pedidos" } }), { ip: "1.1.1.1" });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const as = (method, route, body) => call(method, route, { cookie, body });
  const web = async (extra = {}) => {
    const r = await pub(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
      modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "mercadopago", items: TORTA, ...extra,
    }) }), { ip: String(Math.random()) });
    const j = await r.json();
    assert.equal(r.status, 201, j.error);
    return j.ref.split(".");
  };
  const manual = (extra = {}) => as("POST", "pedido-nuevo", {
    modo: "retiro", date: FUT, franja: "manana01", name: "Cliente del local", phone: "1155550000", metodo: "efectivo", items: TORTA, ...extra,
  });
  const accion = (code, action, extra = {}) => as("POST", "pedido", { code, action, ...extra });
  const hold = (code) => stores.limites.get("hold_" + code, { type: "json" });
  const torta = async (dia = FUT) => (await readLedger(stores, dia)).pedidos; // pedidos guardados ese día
  return { stores, pub, as, web, manual, accion, hold, torta };
}

test("pedido de la web con Mercado Pago: queda pendiente con su espera (hold) y el cupo guardado; al pagarse se confirma y deja de esperar", async () => {
  const { web, hold, stores, torta } = await setup();
  const [code, token] = await web();
  const antes = await findOrder(stores, code);
  assert.equal(antes.rec.status, "pendiente");
  assert.equal(antes.rec.pago.paid, false);
  assert.equal(antes.rec.pago.adelanto, 20000);
  assert.ok(antes.rec.pago.holdUntil > Date.now(), "tiene vencimiento");
  assert.ok(antes.rec.pago.payUrl);
  assert.deepEqual(await hold(code), { code, until: antes.rec.pago.holdUntil });
  assert.equal(await torta(), 1);
  const r = await applyPayment(stores, { id: 99, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: `${code}.${token}` });
  assert.equal(r.outcome, "confirmed");
  assert.equal((await findOrder(stores, code)).rec.status, "confirmado");
  assert.equal(await hold(code), null, "ya no hay que liberarlo solo");
  assert.equal(await torta(), 1, "el cupo sigue guardado");
});

test("pedido manual: queda confirmado, con lo cobrado que se indique, en una sola escritura y sin espera de pago", async () => {
  const { manual, hold, stores } = await setup();
  let escrituras = 0;
  const orig = stores.pedidos.setJSON.bind(stores.pedidos);
  stores.pedidos.setJSON = (...a) => { escrituras++; return orig(...a); };

  let r = await manual();
  assert.equal(r.status, 201, r.body.error);
  let p = r.body.pedido;
  assert.deepEqual([p.status, p.pago.paid, p.pago.pagado, p.pago.adelanto, p.source], ["confirmado", true, 0, 0, "manual"]);
  assert.equal(await hold(p.code), null);

  r = await manual({ metodo: "transferencia", pagado: "total" });
  p = r.body.pedido;
  assert.deepEqual([p.status, p.pago.paid, p.pago.pagado], ["confirmado", true, 20000]);

  r = await manual({ pagado: 5000 });
  p = r.body.pedido;
  assert.deepEqual([p.status, p.pago.pagado], ["confirmado", 5000]);
  assert.equal(escrituras, 3, "cada pedido manual se guarda una sola vez");
});

test("cobrar desde el panel: adelanto, total o nada; cobrar saca la espera y confirma; desmarcar no cambia el estado", async () => {
  const { web, accion, hold, stores } = await setup();
  const [a] = await web();
  assert.notEqual(await hold(a), null);
  assert.equal((await accion(a, "pago", { monto: "xx" })).status, 400);
  assert.notEqual(await hold(a), null, "un intento rechazado no toca nada");
  const r = await accion(a, "pago", { monto: "adelanto" });
  assert.deepEqual([r.body.pedido.status, r.body.pedido.pago.paid, r.body.pedido.pago.pagado], ["confirmado", true, 20000]);
  assert.equal(await hold(a), null);
  const n = await accion(a, "pago", { monto: "nada" });
  assert.deepEqual([n.body.pedido.status, n.body.pedido.pago.paid, n.body.pedido.pago.pagado], ["confirmado", false, 0], "desmarcar el cobro no vuelve el estado atrás");
  assert.equal((await findOrder(stores, a)).rec.pago.paid, false);
  const t = await accion(a, "pago", { monto: "total" });
  assert.equal(t.body.pedido.pago.pagado, 20000);
});

test("estados desde el panel: pasar de estado saca la espera; entregar o no-retiro solo desde el día del pedido; entregar cobrando suma lo cobrado", async () => {
  const { web, manual, accion, hold } = await setup();
  const [a] = await web();
  assert.equal((await accion(a, "estado", { estado: "inventado" })).status, 400);
  assert.equal((await accion(a, "estado", { estado: "cancelado" })).status, 400, "cancelar es otra acción");
  assert.equal((await accion(a, "estado", { estado: "entregado" })).status, 400, "todavía no llegó el día");
  assert.equal((await accion(a, "estado", { estado: "no_retiro" })).status, 400);
  assert.notEqual(await hold(a), null, "los rechazos no tocan nada");
  assert.equal((await accion(a, "estado", { estado: "confirmado" })).status, 200);
  assert.equal(await hold(a), null);

  const b = (await manual({ date: HOY })).body.pedido.code;
  const r = await accion(b, "estado", { estado: "entregado", cobrado: true });
  assert.equal(r.status, 200, r.body.error);
  assert.deepEqual([r.body.pedido.status, r.body.pedido.pago.pagado], ["entregado", 20000]);
});

test("cancelar desde el panel: archiva, saca la espera, marca el código como archivado y libera el cupo", async () => {
  const { web, accion, hold, stores, torta } = await setup();
  const [code] = await web();
  const viva = await findOrder(stores, code);
  assert.equal(await torta(), 1);
  assert.equal((await accion(code, "cancelar")).status, 200);
  assert.equal(await stores.pedidos.get(viva.key, { type: "json" }), null);
  const arc = await stores.archivo.get(viva.key, { type: "json" });
  assert.deepEqual([arc.status, arc.cancelReason], ["cancelado", "panel"]);
  assert.equal((await stores.codigos.get(code, { type: "json" })).archived, true);
  assert.equal(await hold(code), null);
  assert.equal(await torta(), 0);
  assert.equal((await accion(code, "estado", { estado: "confirmado" })).status, 400, "un cancelado ya no se toca");
});

test("reprogramar: mueve el pedido y su cupo; con pago de Mercado Pago pendiente no se puede", async () => {
  const { web, manual, accion, stores, torta } = await setup();
  const [esperando] = await web();
  const r0 = await accion(esperando, "reprogramar", { date: FUT2, franja: "tarde001" });
  assert.equal(r0.status, 400);
  assert.equal(await torta(FUT), 1, "no se movió nada");

  const code = (await manual()).body.pedido.code;
  const antes = await findOrder(stores, code);
  const r = await accion(code, "reprogramar", { date: FUT2, franja: "tarde001" });
  assert.equal(r.status, 200, r.body.error);
  const ahora = await findOrder(stores, code);
  assert.equal(ahora.key, `${FUT2}_${code}`);
  assert.equal(await stores.pedidos.get(antes.key, { type: "json" }), null);
  assert.deepEqual([ahora.rec.date, ahora.rec.franja.id, ahora.rec.movedFrom.date], [FUT2, "tarde001", FUT]);
  assert.equal(await torta(FUT), 1, "queda solo el pedido que esperaba el pago");
  assert.equal(await torta(FUT2), 1);
});

test("vencimiento: solo se libera lo que sigue pendiente, con Mercado Pago y sin pago ni revisión; la espera se borra siempre", async () => {
  const { web, manual, stores, hold, torta } = await setup();
  const tarde = Date.now() + 120 * MIN;
  const [libre] = await web({ items: MEDIA });                                   // pendiente, sin pagar → se cancela
  const [conRevision] = await web({ items: MEDIA });                             // pagó otro monto → queda para revisar
  await applyPayment(stores, { id: 5, status: "approved", currency_id: "ARS", transaction_amount: 777, external_reference: `${conRevision}.${(await findOrder(stores, conRevision)).rec.token}` });
  const m = (await manual({ items: MEDIA })).body.pedido.code;                   // no es de Mercado Pago
  await stores.limites.setJSON("hold_" + m, { code: m, until: Date.now() }); // una espera que no corresponde: igual se limpia
  const [confirmado] = await web({ items: MEDIA });
  const f = await findOrder(stores, confirmado);
  await stores.pedidos.setJSON(f.key, { ...f.rec, status: "confirmado" });

  assert.equal(await torta(), 4);
  assert.equal(await releaseExpired(stores, tarde), 1);
  assert.equal((await findOrder(stores, libre)).archived, true);
  assert.equal((await findOrder(stores, libre)).rec.cancelReason, "sin_pago");
  for (const c of [conRevision, m, confirmado]) assert.equal((await findOrder(stores, c)).archived, false, c + " sigue vivo");
  for (const c of [libre, conRevision, m, confirmado]) assert.equal(await hold(c), null, "la espera de " + c + " se borró");
  assert.equal(await torta(), 3, "solo se liberó el cupo del pedido vencido");
});

test("revivir: un pago que llega tarde devuelve el pedido a vivo y vuelve a guardar el cupo; sin cupo queda como pago sin pedido", async () => {
  const { web, stores, torta } = await setup();
  const [code, token] = await web();
  await releaseExpired(stores, Date.now() + 120 * MIN);
  assert.equal((await stores.codigos.get(code, { type: "json" })).archived, true);
  assert.equal(await torta(), 0);
  const pay = { id: 8, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: `${code}.${token}` };
  const r = await applyPayment(stores, pay);
  assert.equal(r.outcome, "revived");
  const viva = await findOrder(stores, code);
  assert.deepEqual([viva.archived, viva.rec.status, viva.rec.pago.paid, viva.rec.cancelReason], [false, "confirmado", true, undefined]);
  assert.equal(await torta(), 1);
  assert.equal(await stores.archivo.get(viva.key, { type: "json" }), null, "ya no está en el archivo");

  // Otro pedido vence y, antes de que pague, se llena el cupo de la torta (3 por día)
  const [c2, t2] = await web();
  await releaseExpired(stores, Date.now() + 120 * MIN);
  for (let i = 0; i < 2; i++) await web({ metodo: "efectivo" });
  const r2 = await applyPayment(stores, { id: 9, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: `${c2}.${t2}` });
  assert.equal(r2.outcome, "orphan");
  assert.equal((await listOrphans(stores))[0].reason, "sin_cupo");
  assert.equal((await findOrder(stores, c2)).archived, true);
});
