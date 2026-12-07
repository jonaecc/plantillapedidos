// Pruebas de seguridad: lo que un atacante (o un error de tipeo) podría intentar. Todo contra el código real, con almacenes en memoria.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler } from "../netlify/lib/admin-handler.mjs";
import { createHandler } from "../netlify/lib/handler.mjs";
import { createFotoHandler } from "../netlify/lib/fotos.mjs";
import { codeFor, stepAt } from "../netlify/lib/totp.mjs";
import { addDays, normalizeConfig, orderDays, todayAR } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed } from "./helpers.mjs";

const PASS = "clave-super-larga-1234";
const FUT = orderDays(normalizeConfig(CONFIG).config).at(-1);
const H = { "x-requested-with": "pedidos" };

async function setup(opts = {}) {
  const stores = fakeStores();
  await seed(stores);
  const admin = createAdminHandler(stores, { adminToken: PASS, ...opts });
  const pub = createHandler(stores);
  const call = async (method, route, { body, cookie, ip = "1.1.1.1", csrf = true } = {}) => {
    const r = await admin(new Request("http://x/api/admin/" + route, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(cookie ? { cookie } : {}), ...(csrf ? H : {}) },
    }), { ip });
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  const ck = (r) => r.headers.get("set-cookie")?.split(";")[0];
  const login = async (extra = {}, ip) => call("POST", "login", { body: { password: PASS, ...extra }, ip });
  const sesion = ck(await login());
  const publico = async (path, { method = "GET", body, ip = String(Math.random()) } = {}) => {
    const r = await pub(new Request("http://x/api/pedidos" + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }), { ip });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { stores, call, login, sesion, ck, publico, as: (m, r, o = {}) => call(m, r, { cookie: sesion, ...o }) };
}

// ---------- /admin: nada sin sesión ----------
test("todas las rutas del panel devuelven 401 sin sesión (cualquier método)", async () => {
  const { call } = await setup();
  const rutas = ["me", "resumen", "pedidos", "buscar?code=ABCDEF", "pedido", "pedido-nuevo", "cupos?dia=2026-01-01", "productos", "producto", "producto-borrar",
    "producto-agotado", "productos-orden", "clientes", "cliente-nota", "metricas", "config", "recordatorio-prueba", "pago-huerfano", "mp-conectar", "mp-desconectar",
    "foto", "2fa", "2fa-iniciar", "2fa-activar", "2fa-desactivar"];
  for (const r of rutas) for (const m of ["GET", "POST", "PUT", "DELETE"]) {
    const res = await call(m, r, { body: m === "GET" ? undefined : {} });
    assert.equal(res.status, 401, `${m} ${r}`);
  }
});

test("sesiones inventadas, vencidas o vacías no entran", async () => {
  const { call } = await setup();
  for (const c of ["tx_session=9999999999.AAAA", "tx_session=1.AAAA", "tx_session=", "tx_session=abc", "otra=cosa"]) {
    assert.equal((await call("GET", "config", { cookie: c })).status, 401, c);
  }
});

test("un cambio con sesión pero sin el encabezado anti-CSRF se rechaza", async () => {
  const { as } = await setup();
  assert.equal((await as("PUT", "config", { body: {}, csrf: false })).status, 403);
});

test("la clave no puede viajar como objeto ni como lista (inyección)", async () => {
  const { call } = await setup();
  for (const password of [{ $ne: "" }, ["a"], 12345, null, true]) assert.equal((await call("POST", "login", { body: { password } })).status, 401);
});

// ---------- Pedidos ajenos (IDOR) ----------
test("un pedido solo se ve con su código Y su clave secreta; la vista pública no filtra datos", async () => {
  const { publico } = await setup();
  const c = await publico("", { method: "POST", body: { modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "11 5555 1234", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 1 }] } });
  assert.equal(c.status, 201);
  const [code] = c.body.ref.split(".");
  assert.equal((await publico("?pedido=" + code)).status, 404);
  assert.equal((await publico("?pedido=" + code + ".aaaaaaaaaaaaaaaa")).status, 404);
  assert.equal((await publico("?pedido=../../etc/passwd.x")).status, 404);
  assert.equal((await publico("?pedido=" + encodeURIComponent(c.body.ref))).status, 200);
  const v = JSON.stringify((await publico("?pedido=" + encodeURIComponent(c.body.ref))).body);
  assert.ok(!v.includes("5555 1234") && !v.includes("notaInterna") && !v.includes('"token"'), "no debe mostrar teléfono, notas internas ni la clave");
  assert.ok(!JSON.stringify((await publico("?config")).body).includes("mi.negocio.ok"), "el alias no va en la configuración pública");
});

test("las fotos validan el id (nada de rutas con ../)", async () => {
  const { stores } = await setup();
  const fot = createFotoHandler(stores);
  for (const id of ["../../config", "a".repeat(41), "x", "A".repeat(12), "a/b/cccccccccc"]) {
    const r = await fot(new Request("http://x/fotos/" + encodeURIComponent(id)), { params: { id } });
    assert.equal(r.status, 404, id);
  }
});

// ---------- Valores fuera de rango ----------
test("pedido público: cantidades, fechas y textos fuera de rango se rechazan", async () => {
  const { publico } = await setup();
  const base = { modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "11 5555 1234", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 1 }] };
  const malos = {
    "cantidad 0": (b) => (b.items[0].qty = 0), "cantidad negativa": (b) => (b.items[0].qty = -5), "cantidad enorme": (b) => (b.items[0].qty = 1e9),
    "cantidad texto": (b) => (b.items[0].qty = "uno"), "cantidad null": (b) => (b.items[0].qty = null),
    "41 productos": (b) => (b.items = Array(41).fill({ pid: "pmedia01", qty: 1 })), "producto inexistente": (b) => (b.items[0].pid = "noexiste"),
    "pid __proto__": (b) => (b.items[0].pid = "__proto__"), "nombre corto": (b) => (b.name = "A"), "teléfono corto": (b) => (b.phone = "123"),
    "fecha pasada": (b) => (b.date = "2020-01-01"), "fecha inválida": (b) => (b.date = "2026-13-45"), "franja inventada": (b) => (b.franja = "zzzzzzzz"),
    "modo inventado": (b) => (b.modo = "volando"), "pago inventado": (b) => (b.metodo = "bitcoin"), "items no es lista": (b) => (b.items = { length: 5 }),
  };
  for (const [n, f] of Object.entries(malos)) {
    const b = structuredClone(base); f(b);
    const r = await publico("", { method: "POST", body: b });
    assert.equal(r.status, 400, n);
  }
});

test("el precio lo pone el servidor: lo que mande el navegador se ignora", async () => {
  const { publico } = await setup();
  const r = await publico("", { method: "POST", body: { modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "11 5555 1234", metodo: "efectivo", total: 1, items: [{ pid: "pmedia01", qty: 2, price: 1, unit: 1, subtotal: 1 }] } });
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.total, 12000);
});

test("cuerpos enormes o rotos se rechazan sin romper nada", async () => {
  const { publico } = await setup();
  assert.equal((await publico("", { method: "POST", body: { nota: "x".repeat(20000) } })).status, 413);
  const rota = await createHandler(fakeStores())(new Request("http://x/api/pedidos", { method: "POST", body: "{no es json" }), { ip: "9.9.9.9" });
  assert.equal(rota.status, 400);
});

test("un texto con HTML no pasa como código: se limpia", async () => {
  const { publico, as } = await setup();
  const r = await publico("", { method: "POST", body: { modo: "retiro", date: FUT, franja: "manana01", name: "<img src=x onerror=alert(1)> Perez", phone: "11 5555 1234", metodo: "efectivo", nota: "<script>alert(1)</script>", items: [{ pid: "pmedia01", qty: 1 }] } });
  assert.equal(r.status, 201);
  const p = (await as("GET", "buscar?code=" + r.body.pedido.code)).body.pedido;
  assert.ok(!/[<>]/.test(p.name), p.name);
});

// ---------- Precio inválido en el panel ----------
test("panel: un precio inválido se rechaza en vez de guardarse como $0", async () => {
  const { as } = await setup();
  const base = { cat: "Dulces", activo: true, maxPorPedido: 5, opciones: [] };
  for (const [n, price] of [["negativo", -100], ["gigante", 1e15], ["texto", "20.000,50"], ["texto libre", "gratis"], ["infinito", "Infinity"]]) {
    const r = await as("POST", "producto", { body: { ...base, n: "Alfajor", price } });
    assert.equal(r.status, 400, n);
    assert.match(r.body.error, /precio/i, n);
  }
  const ok = await as("POST", "producto", { body: { ...base, n: "Alfajor", price: 1500 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.producto.price, 1500);
  assert.equal((await as("POST", "producto", { body: { ...base, n: "Regalo", price: 0 } })).status, 200, "precio 0 es válido (producto sin costo, a propósito)");
});

test("panel: ids y claves con formato raro se rechazan", async () => {
  const { as } = await setup();
  assert.equal((await as("POST", "cliente-nota", { body: { key: "../../x", notes: "a" } })).status, 400);
  assert.equal((await as("GET", "buscar?code=" + encodeURIComponent("' OR 1=1 --"))).status, 404);
  assert.equal((await as("GET", "pedidos?desde=2000-01-01&hasta=2999-01-01")).status, 400);
  const r = await as("POST", "producto", { body: { cat: "X", n: "Nombre ok", price: 10, id: "../../x", foto: "../../config" } });
  assert.equal(r.status, 200);
  assert.match(r.body.producto.id, /^[a-z0-9]{6,40}$/);
  assert.equal(r.body.producto.foto, "");
});

// ---------- Segundo paso con app autenticadora ----------
async function conDosPasos(opts) {
  const t = await setup(opts);
  const ini = await t.as("POST", "2fa-iniciar");
  assert.equal(ini.status, 200);
  assert.match(ini.body.secret, /^[A-Z2-7]{32}$/);
  assert.match(ini.body.uri, /^otpauth:\/\/totp\//);
  const act = await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } });
  assert.equal(act.status, 200);
  const nueva = t.ck(act);
  // para poder reusar códigos de la ventana actual en las pruebas, se "olvida" el último usado
  const reiniciarUso = async () => { const r = await t.stores.config.get("twofa", { type: "json" }); await t.stores.config.setJSON("twofa", { ...r, lastStep: -1 }); };
  await reiniciarUso();
  return { ...t, secret: ini.body.secret, nueva, reiniciarUso, codigo: (d = 0) => codeFor(ini.body.secret, stepAt() + d) };
}

test("2FA: activarlo exige un código bueno y cierra las otras sesiones abiertas", async () => {
  const t = await setup();
  const ini = await t.as("POST", "2fa-iniciar");
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: "000000" } })).status, 400);
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } })).status, 200);
  assert.equal((await t.as("GET", "me")).status, 401, "la sesión vieja deja de valer");
  assert.equal((await t.call("GET", "2fa", { cookie: t.ck(await t.login({ code: codeFor(ini.body.secret, stepAt() + 1) })) })).body.activo, true);
});

test("2FA: sin pedir activar antes, no se puede confirmar; y vence a los 10 minutos", async () => {
  const t = await setup();
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: "123456" } })).status, 400);
  const ini = await t.as("POST", "2fa-iniciar");
  const p = await t.stores.limites.get("twofa_pending", { type: "json" });
  await t.stores.limites.setJSON("twofa_pending", { ...p, exp: Date.now() - 1 });
  const r = await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /10 minutos/);
});

test("2FA: con la clave sola no se entra; con clave y código correcto sí", async () => {
  const t = await conDosPasos();
  const sola = await t.login();
  assert.equal(sola.status, 401);
  assert.equal(sola.body.need2fa, true);
  assert.equal(sola.headers.get("set-cookie"), null, "no entrega sesión");
  const mal = await t.login({ code: "000000" });
  assert.equal(mal.status, 401);
  assert.equal(mal.headers.get("set-cookie"), null);
  const bien = await t.login({ code: t.codigo() });
  assert.equal(bien.status, 200);
  assert.equal((await t.call("GET", "me", { cookie: t.ck(bien) })).status, 200);
});

test("2FA: el código correcto pero con la clave equivocada tampoco entra", async () => {
  const t = await conDosPasos();
  const r = await t.call("POST", "login", { body: { password: "clave-equivocada-1234", code: t.codigo() } });
  assert.equal(r.status, 401);
  assert.equal(r.body.need2fa, undefined, "no revela si el código estaba bien");
});

test("2FA: un código usado no sirve otra vez", async () => {
  const t = await conDosPasos();
  const c = t.codigo();
  assert.equal((await t.login({ code: c })).status, 200);
  const otra = await t.login({ code: c });
  assert.equal(otra.status, 401);
  assert.equal(otra.headers.get("set-cookie"), null);
});

test("2FA: códigos de la app mal escritos bloquean (por conexión y en total)", async () => {
  const t = await conDosPasos();
  const estados = [];
  for (let i = 0; i < 6; i++) estados.push((await t.login({ code: "00000" + i }, "7.7.7.7")).status);
  assert.deepEqual(estados, [401, 401, 401, 401, 401, 429]);
  // el bloqueo "en total" frena también a quien cambia de conexión en cada intento
  const t2 = await conDosPasos();
  for (let i = 0; i < 5; i++) await t2.login({ code: "11111" + i }, "10.0.0." + i);
  const r = await t2.login({ code: t2.codigo() }, "10.9.9.9");
  assert.equal(r.status, 429, "aunque el código sea bueno, hay un bloqueo general");
});

test("2FA: desactivar exige un código bueno; después se entra solo con la clave", async () => {
  const t = await conDosPasos();
  const sesion = t.ck(await t.login({ code: t.codigo() }));
  await t.reiniciarUso();
  assert.equal((await t.call("POST", "2fa-desactivar", { cookie: sesion, body: { code: "000000" } })).status, 400);
  assert.equal((await t.call("POST", "2fa-desactivar", { cookie: sesion })).status, 400, "sin código no se puede");
  const ok = await t.call("POST", "2fa-desactivar", { cookie: sesion, body: { code: t.codigo() } });
  assert.equal(ok.status, 200);
  assert.equal((await t.login()).status, 200);
});

test("2FA: el interruptor de emergencia (ADMIN_2FA=off) permite entrar solo con la clave", async () => {
  const t = await conDosPasos();
  const apagado = createAdminHandler(t.stores, { adminToken: PASS, twoFactorOff: true });
  const r = await apagado(new Request("http://x/api/admin/login", { method: "POST", body: JSON.stringify({ password: PASS }), headers: H }), { ip: "3.3.3.3" });
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const st = await apagado(new Request("http://x/api/admin/2fa", { headers: { cookie } }), {});
  assert.deepEqual(await st.json(), { activo: true, apagado: true });
});

test("2FA: la clave del segundo paso no aparece en la configuración ni en el resumen", async () => {
  const t = await conDosPasos();
  const cookie = t.ck(await t.login({ code: t.codigo() }));
  for (const ruta of ["config", "resumen", "productos"]) {
    const r = await t.call("GET", ruta, { cookie });
    assert.ok(!JSON.stringify(r.body).includes(t.secret), ruta);
  }
});

test("cambiar ADMIN_TOKEN cierra todas las sesiones, con o sin segundo paso", async () => {
  const t = await setup();
  const otra = createAdminHandler(t.stores, { adminToken: "otra-clave-larga-distinta-9876" });
  const r = await otra(new Request("http://x/api/admin/me", { headers: { cookie: t.sesion } }), {});
  assert.equal(r.status, 401);
});

test("sin ADMIN_TOKEN válido (menos de 16 caracteres) el panel queda bloqueado", async () => {
  const t = await setup();
  const corto = createAdminHandler(t.stores, { adminToken: "corta" });
  const r = await corto(new Request("http://x/api/admin/login", { method: "POST", body: JSON.stringify({ password: "corta" }), headers: H }), { ip: "5.5.5.5" });
  assert.equal(r.status, 401);
});
