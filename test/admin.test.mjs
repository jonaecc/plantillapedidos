import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler } from "../netlify/lib/admin-handler.mjs";
import { createHandler } from "../netlify/lib/handler.mjs";
import { createFotoHandler, imageType } from "../core/fotos.mjs";
import { findOrder, readLedger } from "../netlify/lib/data.mjs";
import { cancelOrder } from "../netlify/lib/pedido.mjs";
import { MAX_FAILS, saveTwoFa } from "../core/auth.mjs";
import { codeFor, newSecret, stepAt } from "../core/totp.mjs";
import { applyPayment } from "../netlify/lib/pedido.mjs";
import { addDays, normalizeConfig, orderDays, todayAR } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed, senaEn } from "./helpers.mjs";

const PASS = "clave-super-larga-1234";
const DIAS = orderDays(normalizeConfig(CONFIG).config);
const FUT = DIAS.at(-1), FUT2 = DIAS.at(-2), FUT3 = DIAS.at(-3);
const HOY = todayAR();

async function setup({ token = PASS, cfg = {}, mailer = null, geo = null, reverse = null } = {}) {
  const stores = fakeStores();
  await seed(stores, cfg);
  const admin = createAdminHandler(stores, { adminToken: token, mailer, geo, reverse });
  const pub = createHandler(stores);
  const call = async (method, route, { body, cookie, ip = "1.1.1.1", csrf = true, raw, type, headers: extra = {} } = {}) => {
    const r = await admin(new Request("http://x/api/admin/" + route, {
      method,
      body: raw ?? (body ? JSON.stringify(body) : undefined),
      headers: { ...(cookie ? { cookie } : {}), ...(csrf ? { "x-requested-with": "pedidos" } : {}), ...(type ? { "content-type": type } : {}), ...extra },
    }), { ip });
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  const login = (password = PASS, ip) => call("POST", "login", { body: { password }, ip });
  const cookie = (await login()).headers?.get("set-cookie")?.split(";")[0];
  const as = (method, route, opts = {}) => call(method, route, { cookie, ...opts });
  const order = async (extra = {}) => {
    const r = await pub(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
      modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "efectivo",
      items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }], ...extra,
    }) }), { ip: String(Math.random()) });
    const j = await r.json();
    assert.equal(r.status, 201, j.error);
    return j.ref.split(".")[0];
  };
  return { stores, call, login, as, order, cookie };
}

// ---------- Login y sesión ----------
test("login correcto: cookie HttpOnly + Secure + SameSite=Strict, y /me entra", async () => {
  const { login, call } = await setup();
  const r = await login();
  assert.equal(r.status, 200);
  const c = r.headers.get("set-cookie");
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\/api\/admin/);
  assert.equal((await call("GET", "me", { cookie: c.split(";")[0] })).status, 200);
});

test("sin sesión o con cookie falsa: 401 en todo", async () => {
  const { call } = await setup();
  for (const route of ["me", "resumen", "pedidos", "productos", "clientes", "metricas", "config"]) {
    assert.equal((await call("GET", route)).status, 401, route);
    assert.equal((await call("GET", route, { cookie: "tx_session=9999999999.firmafalsa" })).status, 401, route);
  }
  assert.equal((await call("POST", "foto", { raw: "x" })).status, 401);
});

test("clave incorrecta, bloqueo tras varios intentos y panel apagado sin ADMIN_TOKEN", async () => {
  const { login } = await setup();
  const r = await login("mala-mala-mala-mala", "5.5.5.5");
  assert.equal(r.status, 401);
  for (let i = 0; i < 4; i++) await login("mala-mala-mala-mala", "5.5.5.5");
  assert.equal((await login(PASS, "5.5.5.5")).status, 429);
  const corto = await setup({ token: "corta" });
  assert.equal((await corto.login("corta")).status, 401);
});

test("sin el encabezado propio, los cambios se rechazan (CSRF)", async () => {
  const { as } = await setup();
  assert.equal((await as("POST", "pedido", { body: { code: "AAAAAA", action: "cancelar" }, csrf: false })).status, 403);
  assert.equal((await as("PUT", "config", { body: CONFIG, csrf: false })).status, 403);
  assert.equal((await as("GET", "pedidos", { csrf: false })).status, 200); // leer sí
});

// ---------- Pedidos ----------
test("lista de pedidos por rango y búsqueda por código", async () => {
  const { as, order } = await setup();
  const code = await order();
  await order({ date: FUT2 });
  const r = await as("GET", `pedidos?desde=${FUT}&hasta=${FUT}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.pedidos.length, 1);
  assert.equal(r.body.pedidos[0].phone, "2944123456"); // el panel sí ve el teléfono
  assert.equal((await as("GET", "pedidos")).body.pedidos.length, 2);
  assert.equal((await as("GET", "buscar?code=" + code.toLowerCase())).body.pedido.code, code);
  assert.equal((await as("GET", "buscar?code=ZZZZZZ")).status, 404);
  assert.equal((await as("GET", `pedidos?desde=${FUT}&hasta=${HOY}`)).status, 400);
});

test("estados: listo, y entregado/no retiró solo desde el día del pedido", async () => {
  const { as, order } = await setup();
  const code = await order();
  const r = await as("POST", "pedido", { body: { code, action: "estado", estado: "listo" } });
  assert.equal(r.body.pedido.status, "listo");
  assert.match((await as("POST", "pedido", { body: { code, action: "estado", estado: "entregado" } })).body.error, /Todavía/);
  assert.equal((await as("POST", "pedido", { body: { code, action: "estado", estado: "inventado" } })).status, 400);
  assert.equal((await as("POST", "pedido", { body: { code, action: "estado", estado: "cancelado" } })).status, 400);
});

test("pagos: transferencia recibida confirma el pedido; cobrar todo deja saldo cero", async () => {
  const { as, order } = await setup({ cfg: { pago: { ...CONFIG.pago, sena: senaEn(50) } } });
  const code = await order({ metodo: "transferencia" });
  let r = await as("GET", "resumen");
  assert.equal(r.body.pagosPendientes.length, 1);
  r = await as("POST", "pedido", { body: { code, action: "pago", monto: "adelanto" } });
  assert.deepEqual({ s: r.body.pedido.status, p: r.body.pedido.pago.pagado }, { s: "confirmado", p: 10000 });
  r = await as("POST", "pedido", { body: { code, action: "pago", monto: "total" } });
  assert.equal(r.body.pedido.pago.pagado, 20000);
  r = await as("POST", "pedido", { body: { code, action: "pago", monto: "nada" } });
  assert.equal(r.body.pedido.pago.pagado, 0);
  assert.equal((await as("POST", "pedido", { body: { code, action: "pago", monto: "mucho" } })).status, 400);
  assert.equal((await as("GET", "resumen")).body.pagosPendientes.length, 0);
});

test("una acción del panel no pisa un pago que entra justo en ese momento (y al revés)", async () => {
  const { as, stores } = await setup({ cfg: { pago: { ...CONFIG.pago, mp: { enabled: true } } } });
  const pub = createHandler(stores, { mp: { configured: true, createPreference: async () => ({ id: "p1", url: "https://www.mercadopago.com.ar/x" }) }, siteUrl: "https://tienda.ar" });
  const r = await pub(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
    modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "mercadopago",
    items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }],
  }) }), { ip: "3.3.3.3" });
  const { ref } = await r.json();
  const code = ref.split(".")[0];
  const pagoMp = { id: 555, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: ref };

  // El pago entra justo antes de que el panel guarde lo que leyó: el panel tiene que volver a leer, no pisarlo.
  const orig = stores.pedidos.setJSON.bind(stores.pedidos);
  let enCurso = false, listo = false;
  stores.pedidos.setJSON = async (...a) => {
    if (!listo && !enCurso) { enCurso = true; await applyPayment(stores, pagoMp); listo = true; }
    return orig(...a);
  };
  const aviso = await as("POST", "pedido", { body: { code, action: "avisado", tipo: "confirmado" } });
  assert.equal(aviso.status, 200);
  const { rec } = await findOrder(stores, code);
  assert.equal(rec.pago.paid, true, "el pago no se perdió");
  assert.equal(rec.status, "confirmado");
  assert.equal(rec.pago.paymentId, "555");
  assert.ok(rec.avisos.confirmado, "el aviso del panel tampoco se perdió");
});

test("dos acciones del panel a la vez sobre el mismo pedido: las dos quedan guardadas", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  const rs = await Promise.all([
    as("POST", "pedido", { body: { code, action: "nota", nota: "sin nueces" } }),
    as("POST", "pedido", { body: { code, action: "avisado", tipo: "listo" } }),
    as("POST", "pedido", { body: { code, action: "estado", estado: "listo" } }),
  ]);
  assert.deepEqual(rs.map((x) => x.status), [200, 200, 200]);
  const { rec } = await findOrder(stores, code);
  assert.equal(rec.notaInterna, "sin nueces");
  assert.ok(rec.avisos.listo);
  assert.equal(rec.status, "listo");
});

test("cancelar libera el cupo y archiva el pedido", async () => {
  const { as, order, stores } = await setup();
  const code = await order({ items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] });
  assert.equal((await readLedger(stores, FUT)).productos.ptorta01, 2);
  assert.equal((await as("POST", "pedido", { body: { code, action: "cancelar" } })).status, 200);
  assert.deepEqual(await readLedger(stores, FUT), { pedidos: 0, franjas: {}, productos: {} });
  const f = await findOrder(stores, code);
  assert.equal(f.archived, true);
  assert.equal(f.rec.cancelReason, "panel");
  assert.match((await as("POST", "pedido", { body: { code, action: "cancelar" } })).body.error, /cancelado/);
  assert.equal((await as("GET", `pedidos?desde=${FUT}&hasta=${FUT}&cancelados=1`)).body.pedidos[0].status, "cancelado");
});

test("cancelar dos veces a la vez libera el cupo una sola vez", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  await order(); // otro pedido que sigue vivo
  const rs = await Promise.all([
    as("POST", "pedido", { body: { code, action: "cancelar" } }),
    as("POST", "pedido", { body: { code, action: "cancelar" } }),
  ]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await readLedger(stores, FUT)).pedidos, 1);
});

test("notas de dos clientes guardadas a la vez: quedan las dos", async () => {
  const { as, stores } = await setup();
  const rs = await Promise.all([
    as("POST", "cliente-nota", { body: { key: "2944111111", notes: "prefiere sin nueces" } }),
    as("POST", "cliente-nota", { body: { key: "2944222222", notes: "paga con transferencia" } }),
  ]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  assert.deepEqual(await stores.clientes.get("notas", { type: "json" }), { 2944111111: "prefiere sin nueces", 2944222222: "paga con transferencia" });
});

// Hace que, justo antes de la primera escritura de un pedido durante la prueba, ocurra otra cosa (como si llegara en ese instante).
// Si el pedido se mueve, "key" limita el momento a las escrituras de esa clave (por ejemplo, la copia en la fecha nueva).
function justoAntesDeGuardar(stores, hacer, { key = null, falla = false } = {}) {
  const orig = stores.pedidos.setJSON.bind(stores.pedidos);
  let entrando = false, hecho = false;
  stores.pedidos.setJSON = async (k, ...a) => {
    if (!hecho && !entrando && (!key || k.startsWith(key))) {
      entrando = true;
      if (falla) { hecho = true; throw new Error("corte"); } // como si el servidor se cortara en este punto
      await hacer();
      hecho = true;
    }
    return orig(k, ...a);
  };
}
const copiasVivas = async (stores, code) => (await stores.pedidos.list()).blobs.filter((b) => b.key.endsWith(code));
const cupoTotal = async (stores) => (await Promise.all([FUT, FUT2, FUT3].map((d) => readLedger(stores, d)))).reduce((n, l) => n + l.pedidos, 0);
const reprogramar = (as, code, date, extra = {}) => as("POST", "pedido", { body: { code, action: "reprogramar", date, franja: "tarde001", ...extra } });

test("reprogramar a dos fechas a la vez (doble clic): queda una sola copia y un solo cupo ocupado", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  const rs = await Promise.all([reprogramar(as, code, FUT2), reprogramar(as, code, FUT3)]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  const vivas = await copiasVivas(stores, code);
  assert.equal(vivas.length, 1);
  assert.equal((await stores.codigos.get(code, { type: "json" })).key, vivas[0].key);
  assert.equal(await cupoTotal(stores), 1);
});

test("reprogramar mientras otra pestaña cancela: el pedido cancelado no revive", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  justoAntesDeGuardar(stores, () => cancelOrder(stores, code, "panel"));
  const r = await reprogramar(as, code, FUT2);
  assert.equal(r.status, 400);
  assert.equal((await findOrder(stores, code)).archived, true);
  assert.equal((await copiasVivas(stores, code)).length, 0);
  assert.equal(await cupoTotal(stores), 0);
});

test("reprogramar un pedido pagado justo cuando llega la devolución: no se pierde la devolución", async () => {
  const { as, stores } = await setup({ cfg: { pago: { ...CONFIG.pago, mp: { enabled: true } } } });
  const pub = createHandler(stores, { mp: { configured: true, createPreference: async () => ({ id: "p1", url: "https://www.mercadopago.com.ar/x" }) }, siteUrl: "https://tienda.ar" });
  const r0 = await pub(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify({
    modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "mercadopago",
    items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Chocolate" }] }],
  }) }), { ip: "3.3.3.3" });
  const { ref } = await r0.json();
  const code = ref.split(".")[0];
  const pagoMp = { id: 555, status: "approved", currency_id: "ARS", transaction_amount: 20000, external_reference: ref };
  await applyPayment(stores, pagoMp);
  justoAntesDeGuardar(stores, () => applyPayment(stores, { ...pagoMp, status: "refunded" }));
  assert.equal((await reprogramar(as, code, FUT2)).status, 200);
  const { rec } = await findOrder(stores, code);
  assert.equal(rec.date, FUT2);
  assert.equal(rec.pago.paid, false);
  assert.equal(rec.pago.review?.reason, "devuelto");
  assert.equal((await copiasVivas(stores, code)).length, 1);
});

test("una nota que llega mientras se reprograma no se pierde", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  justoAntesDeGuardar(stores, async () => {
    assert.equal((await as("POST", "pedido", { body: { code, action: "nota", nota: "sin nueces" } })).status, 200);
  }, { key: FUT2 });
  assert.equal((await reprogramar(as, code, FUT2)).status, 200);
  const { rec } = await findOrder(stores, code);
  assert.equal(rec.date, FUT2);
  assert.equal(rec.notaInterna, "sin nueces");
  assert.equal((await copiasVivas(stores, code)).length, 1);
  assert.equal(await cupoTotal(stores), 1);
});

test("una reprogramación que se cortó a la mitad la termina el próximo cambio sobre el pedido", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  justoAntesDeGuardar(stores, null, { key: FUT2, falla: true });
  await reprogramar(as, code, FUT2).catch(() => {}); // se corta al escribir la copia en la fecha nueva
  assert.equal((await as("POST", "pedido", { body: { code, action: "nota", nota: "retira el hermano" } })).status, 200);
  const { rec } = await findOrder(stores, code);
  assert.equal(rec.date, FUT2);
  assert.equal(rec.notaInterna, "retira el hermano");
  assert.equal((await copiasVivas(stores, code)).length, 1);
  assert.equal(await cupoTotal(stores), 1);
});

test("una cancelación que se cortó a la mitad se termina sola y libera el cupo una sola vez", async () => {
  const { order, stores } = await setup();
  const code = await order();
  await order(); // otro pedido que sigue vivo
  const orig = stores.archivo.setJSON.bind(stores.archivo);
  stores.archivo.setJSON = async () => { throw new Error("corte"); };
  await cancelOrder(stores, code, "panel").catch(() => {});
  stores.archivo.setJSON = orig;
  assert.equal((await cancelOrder(stores, code, "panel")).status, 400); // ya estaba cancelado: se terminó de archivar
  assert.equal((await findOrder(stores, code)).archived, true);
  assert.equal((await readLedger(stores, FUT)).pedidos, 1);
});

test("dos cambios de productos a la vez: se guardan los dos", async () => {
  const { as } = await setup();
  const rs = await Promise.all([
    as("POST", "producto-agotado", { body: { id: "ptorta01", date: FUT, agotado: true } }),
    as("POST", "producto-agotado", { body: { id: "pmedia01", date: FUT, agotado: true } }),
  ]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  let prods = (await as("GET", "productos")).body.productos;
  assert.deepEqual(prods.filter((p) => p.agotado.includes(FUT)).map((p) => p.id).sort(), ["pmedia01", "ptorta01"]);
  const T = prods.find((p) => p.id === "ptorta01"), M = prods.find((p) => p.id === "pmedia01");
  const rs2 = await Promise.all([
    as("POST", "producto", { body: { ...T, price: T.price + 1000 } }),
    as("POST", "producto", { body: { ...M, price: M.price + 500 } }),
  ]);
  assert.deepEqual(rs2.map((r) => r.status), [200, 200]);
  prods = (await as("GET", "productos")).body.productos;
  assert.equal(prods.find((p) => p.id === "ptorta01").price, T.price + 1000);
  assert.equal(prods.find((p) => p.id === "pmedia01").price, M.price + 500);
});

test("Ajustes: guardar con una versión vieja avisa en vez de pisar lo que otro guardó", async () => {
  const { as } = await setup();
  const A = (await as("GET", "config")).body, B = (await as("GET", "config")).body;
  assert.ok(A.version);
  const rA = await as("PUT", "config", { body: { ...A.config, aviso: "Cerrado por vacaciones" }, headers: { "x-version": A.version } });
  assert.equal(rA.status, 200);
  assert.ok(rA.body.version && rA.body.version !== A.version);
  const rB = await as("PUT", "config", { body: { ...B.config, salon: "Otro nombre" }, headers: { "x-version": B.version } });
  assert.equal(rB.status, 409);
  assert.match(rB.body.error, /cambi/);
  const final = (await as("GET", "config")).body;
  assert.equal(final.config.aviso, "Cerrado por vacaciones");
  assert.equal(final.config.salon, CONFIG.salon);
  // con la versión nueva se puede guardar; sin versión (pantalla vieja abierta) todo sigue funcionando
  assert.equal((await as("PUT", "config", { body: { ...final.config, salon: "Nombre nuevo" }, headers: { "x-version": final.version } })).status, 200);
  assert.equal((await as("PUT", "config", { body: final.config })).status, 200);
});

test("ráfaga de claves incorrectas a la vez: solo se evalúan los intentos permitidos", async () => {
  const { login } = await setup();
  const rs = await Promise.all(Array.from({ length: 30 }, () => login("mala-mala-mala-mala", "7.7.7.7")));
  assert.equal(rs.filter((r) => r.status === 401).length, MAX_FAILS);
  assert.equal(rs.filter((r) => r.status === 429).length, 30 - MAX_FAILS);
  assert.equal((await login(PASS, "7.7.7.7")).status, 429, "el bloqueo queda activo");
});

test("segundo paso: el mismo código usado en dos ingresos a la vez entra una sola vez", async () => {
  const { call, stores } = await setup();
  const secret = newSecret();
  await saveTwoFa(stores, { secret, lastStep: -1, since: 1 });
  const code = codeFor(secret, stepAt());
  const rs = await Promise.all([
    call("POST", "login", { body: { password: PASS, code }, ip: "4.4.4.4" }),
    call("POST", "login", { body: { password: PASS, code }, ip: "4.4.4.5" }),
  ]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 401]);
  assert.equal((await call("POST", "login", { body: { password: PASS, code }, ip: "4.4.4.6" })).status, 401);
});

test("segundo paso: la clave bien y el código todavía sin escribir no gasta intentos", async () => {
  const { call, stores } = await setup();
  await saveTwoFa(stores, { secret: newSecret(), lastStep: -1, since: 1 });
  for (let i = 0; i < MAX_FAILS * 2; i++) {
    const r = await call("POST", "login", { body: { password: PASS }, ip: "4.4.4.9" });
    assert.equal(r.status, 401);
    assert.equal(r.body.need2fa, true);
  }
});

test("reprogramar: mueve el cupo al nuevo día, respeta límites y permite forzar", async () => {
  const { as, order, stores } = await setup();
  const code = await order();
  // FUT2 ya tiene las 3 tortas vendidas
  await order({ date: FUT2, items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] });
  await order({ date: FUT2 });
  const lleno = await as("POST", "pedido", { body: { code, action: "reprogramar", date: FUT2, franja: "tarde001" } });
  assert.equal(lleno.status, 409);
  assert.equal(lleno.body.puedeForzar, true);
  const r = await as("POST", "pedido", { body: { code, action: "reprogramar", date: FUT2, franja: "tarde001", forzar: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.pedido.date, FUT2);
  assert.equal((await readLedger(stores, FUT2)).productos.ptorta01, 4);
  assert.deepEqual((await readLedger(stores, FUT)).productos, {});
  assert.equal((await findOrder(stores, code)).key, `${FUT2}_${code}`);
  assert.match((await as("POST", "pedido", { body: { code, action: "reprogramar", date: "2020-01-01", franja: "tarde001" } })).body.error, /fecha/);
});

test("pedido manual: para hoy, con pago registrado y avisando si supera el cupo", async () => {
  const { as, stores } = await setup();
  const base = { modo: "retiro", date: HOY, franja: "tarde001", name: "Luis", phone: "1155551234", metodo: "efectivo", items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Frutilla" }] }] };
  const r = await as("POST", "pedido-nuevo", { body: { ...base, pagado: "total" } });
  assert.equal(r.status, 201, r.body.error);
  assert.deepEqual({ s: r.body.pedido.status, src: r.body.pedido.source, p: r.body.pedido.pago.pagado }, { s: "confirmado", src: "manual", p: 44000 });
  const sin = await as("POST", "pedido-nuevo", { body: { ...base } });
  assert.equal(sin.status, 409);
  assert.equal(sin.body.puedeForzar, true);
  assert.equal((await as("POST", "pedido-nuevo", { body: { ...base, forzar: true } })).status, 201);
  assert.equal((await readLedger(stores, HOY)).productos.ptorta01, 4);
});

test("envío por distancia en el panel: ubica el local, mide un pedido a mano y lo carga con el tramo", async () => {
  const MAPA = {
    "Belgrano 10, Bariloche": { lat: -41.1335, lng: -71.3103, label: "Belgrano 10, Bariloche, Río Negro" },
    "Mitre 456": { lat: -41.1435, lng: -71.3103, label: "Mitre 456, Bariloche" },
    "Camino lejano 1": { lat: -41.3, lng: -71.3103, label: "Camino lejano, Bariloche" },
  };
  const { as } = await setup({ geo: async (q) => MAPA[q] || null });
  const loc = await as("POST", "geocodificar", { body: { direccion: "Belgrano 10, Bariloche" } });
  assert.deepEqual([loc.status, loc.body.lat, loc.body.lng], [200, -41.1335, -71.3103]);
  assert.equal((await as("POST", "geocodificar", { body: { direccion: "Nada 123" } })).status, 404);
  assert.equal((await as("POST", "geocodificar", { body: { direccion: "x" } })).status, 400);
  const cerca = (await as("POST", "envio-calcular", { body: { direccion: "Mitre 456" } })).body;
  assert.deepEqual([cerca.km, cerca.precio, cerca.fuera], [1.2, 2000, false]);
  const lejos = (await as("POST", "envio-calcular", { body: { direccion: "Camino lejano 1" } })).body;
  assert.deepEqual([lejos.fuera, lejos.precio], [true, null]);
  const base = { modo: "envio", date: FUT, franja: "manana01", name: "Luis", phone: "1155551234", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 1 }], direccion: "Mitre 456" };
  const r = await as("POST", "pedido-nuevo", { body: { ...base, km: cerca.km } });
  assert.equal(r.status, 201, r.body.error);
  assert.deepEqual([r.body.pedido.envio, r.body.pedido.zona.n], [2000, "1,2 km"]);
  assert.match((await as("POST", "pedido-nuevo", { body: base })).body.error, /distancia/);
  assert.match((await as("POST", "pedido-nuevo", { body: { ...base, km: lejos.km } })).body.error, /hasta 6 km/);
});

test("envío por barrio desde el panel: se cargan los barrios con su precio y el pedido manual cobra el del barrio", async () => {
  const { as } = await setup();
  const cur = (await as("GET", "config")).body.config;
  assert.equal(cur.envio.metodo, "distancia", "un negocio que ya tenía tramos sigue por distancia");
  // Barrio sin nombre o repetido: se rechaza con un mensaje claro
  let r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, metodo: "barrios", barrios: [{ n: "", precio: 1000 }] } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /necesita un nombre/);
  r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, metodo: "barrios", barrios: [{ n: "Centro", precio: 1000 }, { n: "centro", precio: 2000 }] } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /mismo nombre/);
  // Sin barrios no se puede ofrecer envío por barrio
  r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, metodo: "barrios", barrios: [] } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /al menos un barrio/);
  // Se guarda, con ids propios y ordenado; sin ubicar el local alcanza
  r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, origen: null, tramos: [], metodo: "barrios", barrios: [{ n: "Norte", precio: 3000 }, { n: "Centro", precio: 1500 }] } } });
  assert.equal(r.status, 200, r.body.error);
  const { barrios, metodo } = r.body.config.envio;
  assert.equal(metodo, "barrios");
  assert.deepEqual(barrios.map((b) => [b.n, b.precio]), [["Centro", 1500], ["Norte", 3000]]);
  assert.ok(barrios.every((b) => /^b[a-z0-9]{7}$/.test(b.id)));
  // Pedido cargado a mano: el precio sale del barrio, sin medir distancia
  const base = { modo: "envio", date: FUT, franja: "manana01", name: "Luis", phone: "1155551234", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 1 }], direccion: "Mitre 456", piso: "Depto 2" };
  const ok = await as("POST", "pedido-nuevo", { body: { ...base, barrio: barrios[1].id } });
  assert.equal(ok.status, 201, ok.body.error);
  assert.deepEqual([ok.body.pedido.envio, ok.body.pedido.zona.n, ok.body.pedido.direccion], [3000, "Norte", "Mitre 456 · Depto 2"]);
  assert.match((await as("POST", "pedido-nuevo", { body: base })).body.error, /barrio/);
});

test("configuración de envío: ubica el local, ordena los tramos y rechaza tramos repetidos", async () => {
  const { as } = await setup();
  const cur = (await as("GET", "config")).body.config;
  let r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, tramos: [{ km: 6, precio: 4500 }, { km: 3, precio: 2500 }] } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.config.envio.tramos, [{ km: 3, precio: 2500 }, { km: 6, precio: 4500 }]);
  r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, tramos: [{ km: 3, precio: 2500 }, { km: 3, precio: 3000 }] } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /misma distancia/);
  r = await as("PUT", "config", { body: { ...cur, envio: { ...cur.envio, origen: null } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /ubicá la dirección de tu local/);
});

test("avisos de WhatsApp y nota interna quedan guardados", async () => {
  const { as, order } = await setup();
  const code = await order();
  const r = await as("POST", "pedido", { body: { code, action: "avisado", tipo: "listo" } });
  assert.ok(r.body.pedido.avisos.listo > 0);
  assert.equal((await as("POST", "pedido", { body: { code, action: "avisado", tipo: "spam" } })).status, 400);
  const n = await as("POST", "pedido", { body: { code, action: "nota", nota: "Paga con billete grande" } });
  assert.equal(n.body.pedido.notaInterna, "Paga con billete grande");
});

// ---------- Productos y fotos ----------
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).buffer;

test("productos: crear, editar, agotar por un día, ordenar y borrar", async () => {
  const { as } = await setup();
  let r = await as("POST", "producto", { body: { n: "Budín", price: 7000, cat: "Budines" } });
  assert.equal(r.status, 200);
  const id = r.body.producto.id;
  assert.equal(r.body.productos.length, 5);
  r = await as("POST", "producto", { body: { ...r.body.producto, price: 7500 } });
  assert.equal(r.body.producto.price, 7500);
  assert.equal(r.body.productos.length, 5);
  assert.match((await as("POST", "producto", { body: { n: "" } })).body.error, /nombre/);
  r = await as("POST", "producto-agotado", { body: { id, date: FUT } });
  assert.deepEqual(r.body.productos.find((p) => p.id === id).agotado, [FUT]);
  r = await as("POST", "producto-agotado", { body: { id, date: FUT, agotado: false } });
  assert.deepEqual(r.body.productos.find((p) => p.id === id).agotado, []);
  r = await as("POST", "productos-orden", { body: { ids: [id, "pmedia01"] } });
  assert.deepEqual(r.body.productos.slice(0, 2).map((p) => p.id), [id, "pmedia01"]);
  r = await as("POST", "producto-borrar", { body: { id } });
  assert.equal(r.body.productos.length, 4);
  assert.equal((await as("POST", "producto-borrar", { body: { id } })).status, 404);
});

test("productos: descontinuar lo saca de la tienda sin borrarlo, y reactivar lo devuelve", async () => {
  const { as, stores } = await setup();
  const pub = createHandler(stores);
  const enTienda = async () => (await (await pub(new Request("http://x/api/pedidos?config"))).json()).productos.map((p) => p.id);
  const torta = (await as("GET", "productos")).body.productos.find((p) => p.id === "ptorta01");
  assert.ok((await enTienda()).includes("ptorta01"));
  let r = await as("POST", "producto", { body: { ...torta, activo: false } });
  assert.equal(r.body.producto.activo, false);
  assert.ok(!(await enTienda()).includes("ptorta01"));
  assert.ok(r.body.productos.some((p) => p.id === "ptorta01"));
  r = await as("POST", "producto", { body: { ...r.body.producto, activo: true } });
  assert.equal(r.body.producto.activo, true);
  assert.ok((await enTienda()).includes("ptorta01"));
});

test("fotos: solo imágenes reales y livianas; se sirven públicas y se borran con el producto", async () => {
  const { as, stores } = await setup();
  assert.equal((await as("POST", "foto", { raw: "<script>alert(1)</script>", type: "image/jpeg" })).status, 415);
  assert.equal((await as("POST", "foto", { raw: new Uint8Array(950 * 1024).fill(0xff) })).status, 413);
  const up = await as("POST", "foto", { raw: JPG, type: "image/jpeg" });
  assert.equal(up.status, 201);
  const fotos = createFotoHandler(stores);
  const r = await fotos(new Request("http://x/fotos/" + up.body.id), { params: { id: up.body.id } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.match(r.headers.get("cache-control"), /immutable/);
  assert.equal((await fotos(new Request("http://x/fotos/../config"), { params: { id: "../config" } })).status, 404);
  const p = await as("POST", "producto", { body: { n: "Con foto", price: 1, foto: up.body.id } });
  await as("POST", "producto-borrar", { body: { id: p.body.producto.id } });
  assert.equal(await stores.fotos.get(up.body.id), null);
  assert.equal(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).buffer), "image/png");
});

// ---------- Ajustes ----------
test("ajustes: guarda lo válido, rechaza lo inválido y no deja activar Mercado Pago sin conectar", async () => {
  const { as } = await setup();
  const cur = (await as("GET", "config")).body.config;
  let r = await as("PUT", "config", { body: { ...cur, minimo: 5000, aviso: "¡Pedí tu rosca!" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.config.minimo, 5000);
  r = await as("PUT", "config", { body: { ...cur, franjas: [] } });
  assert.equal(r.status, 400);
  r = await as("PUT", "config", { body: { ...cur, pago: { ...cur.pago, mp: { enabled: true } } } });
  assert.match(r.body.error, /Mercado Pago/);
});

test("clientes y métricas se arman con los pedidos", async () => {
  const { as, order } = await setup();
  await order();
  await order({ name: "Ana P.", phone: "+54 9 2944 12-3456" }); // mismo número escrito distinto
  await order({ name: "Juan", phone: "1155550000" });
  const c = (await as("GET", "clientes")).body.clientes;
  assert.equal(c.length, 2);
  assert.equal(c.find((x) => x.key === "5492944123456").history.length, 2);
  assert.equal((await as("POST", "cliente-nota", { body: { key: "5492944123456", notes: "Celíaca" } })).status, 200);
  assert.equal((await as("GET", "clientes")).body.clientes.find((x) => x.key === "5492944123456").notes, "Celíaca");
  const m = (await as("GET", "metricas?dias=90")).body.metricas;
  assert.equal(m.dias, 90);
});

test("aviso diario de prueba: avisa si falta configurar el correo", async () => {
  const { as } = await setup();
  assert.match((await as("POST", "recordatorio-prueba")).body.error, /RESEND_API_KEY/);
  const sent = [];
  const conMail = await setup({ mailer: { configured: true, send: async (m) => sent.push(m) }, cfg: { reminders: { enabled: true, email: "yo@negocio.com", hour: 20 } } });
  const r = await conMail.as("POST", "recordatorio-prueba");
  assert.equal(r.status, 200);
  assert.match(sent[0].subject, /^\[Prueba\]/);
});

test("resumen: pedidos de hoy y de mañana, y pedidos viejos sin cerrar", async () => {
  const { as, stores } = await setup();
  const manual = (date) => as("POST", "pedido-nuevo", { body: { modo: "retiro", date, franja: "tarde001", name: "Luis", phone: "1155551234", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 1 }] } });
  await manual(HOY);
  await manual(addDays(HOY, 1));
  const r = (await as("GET", "resumen")).body;
  assert.equal(r.pedidosHoy.length, 1);
  assert.equal(r.pedidosManana.length, 1);
  // Simula un pedido de ayer que quedó sin marcar
  const { blobs } = await stores.pedidos.list();
  const k = blobs.find((b) => b.key.startsWith(HOY)).key;
  const rec = await stores.pedidos.get(k, { type: "json" });
  await stores.pedidos.setJSON(`${addDays(HOY, -1)}_${rec.code}`, { ...rec, date: addDays(HOY, -1) });
  assert.equal((await as("GET", "resumen")).body.sinCerrar.length, 1);
});

test("ubicar el local con el GPS: devuelve la dirección y rechaza coordenadas fuera de Argentina", async () => {
  const { as } = await setup({ reverse: async () => "Belgrano 10, Bariloche" });
  const ok = await as("POST", "geocodificar", { body: { lat: -41.13351234, lng: -71.31031234 } });
  assert.deepEqual([ok.status, ok.body.lat, ok.body.lng, ok.body.label], [200, -41.13351, -71.31031, "Belgrano 10, Bariloche"]);
  assert.equal((await as("POST", "geocodificar", { body: { lat: 51.5, lng: -0.12 } })).status, 400);
  assert.equal((await as("POST", "geocodificar", { body: { lat: [-41], lng: -71 } })).status, 400);
  assert.equal((await as("POST", "geocodificar", { body: { lat: "hola", lng: -71 } })).status, 400);
});

test("mapa en el panel: avisa cuando la dirección es aproximada", async () => {
  const { as } = await setup({ geo: async () => ({ lat: -41.1335, lng: -71.3103, label: "Granada", aprox: true }) });
  assert.equal((await as("POST", "geocodificar", { body: { direccion: "Nueva Granada 222" } })).body.aprox, true);
});
