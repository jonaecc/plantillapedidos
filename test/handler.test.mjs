import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler, MAX_GEO_PER_IP_PER_DAY, MAX_PER_IP_PER_DAY } from "../netlify/lib/handler.mjs";
import { findOrder, loadConfig, loadProducts, readLedger, reserveCapacity } from "../netlify/lib/data.mjs";
import { createOrder } from "../netlify/lib/pedido.mjs";
import { normalizeConfig, orderDays, validateOrder } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed, senaEn } from "./helpers.mjs";

// Un día que siempre se puede pedir (el último de la ventana) y uno de mitad de la ventana
const DIAS = orderDays(normalizeConfig(CONFIG).config);
const FUT = DIAS.at(-1), FUT2 = DIAS.at(-3);

async function setup(cfg = {}, opts = {}) {
  const stores = fakeStores();
  await seed(stores, cfg);
  const h = createHandler(stores, opts);
  const get = async (qs) => { const r = await h(new Request("http://x/api/pedidos?" + qs)); return { status: r.status, body: await r.json() }; };
  const post = async (body, ip = String(Math.random())) => {
    const r = await h(new Request("http://x/api/pedidos", { method: "POST", body: JSON.stringify(body) }), { ip });
    return { status: r.status, body: await r.json() };
  };
  return { stores, h, get, post };
}
const pedido = (extra = {}) => ({
  modo: "retiro", date: FUT, franja: "manana01", name: "Ana Pérez", phone: "2944123456", metodo: "efectivo",
  items: [{ pid: "pmedia01", qty: 1 }], ...extra,
});
const torta = (qty = 1, sabor = "Chocolate") => ({ pid: "ptorta01", qty, opts: [{ g: "Sabor", c: sabor }] });

test("config pública: trae lo necesario y nada privado", async () => {
  const { get } = await setup({ pago: { ...CONFIG.pago, transferencia: { enabled: true, alias: "mi.negocio.ok", cbu: "0000003100012345678901" } } });
  const { status, body } = await get("config");
  assert.equal(status, 200);
  assert.deepEqual(body.modos, ["retiro", "envio"]);
  assert.deepEqual(body.metodos, ["transferencia", "efectivo"]);
  assert.equal(body.productos.length, 4);
  assert.ok(body.dias.includes(FUT));
  const txt = JSON.stringify(body);
  assert.ok(!txt.includes("mi.negocio.ok") && !txt.includes("0000003100012345678901"), "el alias/CBU solo se muestra al pedir");
  assert.ok(!txt.includes("reminders") && !txt.includes("cupoDia"));
  assert.equal(typeof body.productos[0].cupo, "boolean"); // el número de cupo no se publica
});

test("los productos desactivados no aparecen en la tienda", async () => {
  const { stores, get } = await setup();
  const list = await loadProducts(stores);
  list[1].activo = false;
  await stores.config.setJSON("productos", list);
  assert.ok(!(await get("config")).body.productos.some((p) => p.id === list[1].id));
});

test("pedido en efectivo: queda confirmado, con código y link de seguimiento sin datos de otros", async () => {
  const { post, get } = await setup();
  const r = await post(pedido({ items: [torta(1, "Frutilla"), { pid: "pmedia01", qty: 2 }], nota: "Sin azúcar impalpable" }));
  assert.equal(r.status, 201);
  assert.match(r.body.ref, /^[A-Z2-9]{6}\.[a-z2-9]{16}$/);
  assert.equal(r.body.pedido.estado, "confirmado");
  assert.equal(r.body.pedido.total, 34000);
  assert.equal(r.body.pedido.pago.saldo, 34000);
  assert.equal(r.body.pay, null);
  const s = await get("pedido=" + encodeURIComponent(r.body.ref));
  assert.equal(s.status, 200);
  assert.equal(s.body.firstName, "Ana");
  assert.ok(!JSON.stringify(s.body).includes("2944123456"), "no devuelve el teléfono");
  assert.equal(s.body.retiro.direccion, "Calle Falsa 123");
  // Con otra clave secreta no se ve
  const [code] = r.body.ref.split(".");
  assert.equal((await get("pedido=" + code + ".aaaaaaaaaaaaaaaa")).status, 404);
  assert.equal((await get("pedido=cualquiera")).status, 404);
});

test("transferencia: queda pendiente y recién ahí muestra alias y monto", async () => {
  const { post } = await setup({ pago: { ...CONFIG.pago, sena: senaEn(50) } });
  const r = await post(pedido({ metodo: "transferencia", items: [torta(1)] }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.estado, "pendiente");
  assert.deepEqual(r.body.pedido.transferencia, { amount: 10000, alias: "mi.negocio.ok", cbu: "", holder: "Ana", nota: "" });
});

// Mapa de mentira: tres direcciones a distintas distancias del local (el local está en -41.1335, -71.3103)
const MAPA = {
  "Mitre 456": { lat: -41.1435, lng: -71.3103, label: "Mitre 456, Bariloche" }, // ~1,2 km
  "Ruta 40 km 3": { lat: -41.17, lng: -71.3103, label: "Ruta 40, Bariloche" }, // ~4,1 km
  "Camino lejano 1": { lat: -41.3, lng: -71.3103, label: "Camino lejano, Bariloche" }, // ~18,6 km
};
const geo = async (q) => MAPA[q] || null;
const envio = (extra = {}) => pedido({ modo: "envio", direccion: "Ruta 40 km 3", ...extra });

test("seña solo en envíos: retirar se paga al retirar; el envío exige seña por transferencia", async () => {
  const { post } = await setup({ pago: { ...CONFIG.pago, sena: senaEn(30, { modos: ["envio"] }) } }, { geo });
  let r = await post(pedido({ metodo: "efectivo", items: [torta(1)] }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.estado, "confirmado");
  r = await post(envio({ metodo: "efectivo", items: [torta(1)] }));
  assert.equal(r.status, 400, "con seña en todos los envíos, pagar al recibir no existe");
  assert.match(r.body.error, /forma de pago/);
  r = await post(envio({ metodo: "transferencia", items: [torta(1)] }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.estado, "pendiente");
  assert.equal(r.body.pedido.total, 24000);
  assert.equal(r.body.pedido.transferencia.amount, 7200);
  assert.equal(r.body.pedido.pago.saldo, 24000);
});

test("pagar al recibir desactivado: el envío se paga online y el retiro sigue pudiendo pagarse al retirar", async () => {
  const { post, get } = await setup({ pago: { ...CONFIG.pago, efectivo: { retiro: true, envio: false } } }, { geo });
  const cfg = (await get("config")).body;
  assert.deepEqual(cfg.efectivo, { retiro: true, envio: false });
  assert.equal(cfg.sena.retiro.enabled, false);
  let r = await post(envio({ metodo: "efectivo" }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /forma de pago/);
  r = await post(envio({ metodo: "transferencia" }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.pago.adelanto, r.body.pedido.total, "sin seña se paga el total");
  r = await post(pedido({ metodo: "efectivo" }));
  assert.equal(r.status, 201);
});

test("envío por distancia: el servidor mide los km, cobra el tramo y guarda la dirección", async () => {
  const { post, stores } = await setup({}, { geo });
  const r = await post(envio());
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.envio, 4000);
  assert.equal(r.body.pedido.total, 10000);
  assert.equal(r.body.pedido.direccion, "Ruta 40 km 3");
  const found = await findOrder(stores, r.body.ref.split(".")[0]);
  assert.equal(found.rec.zona.n, "4,1 km");
  assert.equal(found.rec.zona.km, 4.1);
  const cerca = await post(envio({ direccion: "Mitre 456" }));
  assert.equal(cerca.body.pedido.envio, 2000);
});

test("envío por distancia: el cliente no puede mandar su propia distancia ni su zona", async () => {
  const { post } = await setup({}, { geo });
  const r = await post(envio({ km: 0.1, zona: "gratis", envio: 0 }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.envio, 4000);
});

test("envío por distancia: fuera del límite, dirección no encontrada o mapa caído no crean pedido", async () => {
  const { post, stores } = await setup({}, { geo });
  let r = await post(envio({ direccion: "Camino lejano 1" }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /18,6 km.*hasta 6 km/);
  r = await post(envio({ direccion: "Calle que no existe 9999" }));
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No encontramos esa dirección/);
  const caido = await setup({}, { geo: async () => { throw new Error("sin servicio"); } });
  r = await caido.post(envio());
  assert.equal(r.status, 503);
  assert.match(r.body.error, /mapa/);
  assert.deepEqual(await readLedger(stores, FUT), { pedidos: 0, franjas: {}, productos: {} });
});

test("envío por distancia: la tienda puede consultar el costo antes de pedir", async () => {
  const { get, h } = await setup({}, { geo });
  const q = (d) => get("envio=" + encodeURIComponent(d));
  let r = await q("Mitre 456");
  assert.deepEqual([r.status, r.body.km, r.body.precio, r.body.fuera, r.body.maxKmTxt], [200, 1.2, 2000, false, "6 km"]);
  assert.equal(r.body.label, "Mitre 456, Bariloche");
  r = await q("Camino lejano 1");
  assert.deepEqual([r.body.fuera, r.body.precio, r.body.km], [true, null, 18.6]);
  assert.equal((await q("Nada 1")).status, 404);
  assert.equal((await q("x")).status, 400);
  // La configuración pública trae los tramos pero no la ubicación del local
  const cfg = (await get("config")).body;
  assert.deepEqual(cfg.envio.tramos, [{ km: 3, precio: 2000 }, { km: 6, precio: 4000 }]);
  assert.equal(cfg.envio.origen, undefined);
  // Tope diario de consultas al mapa por dispositivo/red
  let ultimo;
  for (let i = 0; i <= MAX_GEO_PER_IP_PER_DAY; i++) ultimo = await h(new Request("http://x/api/pedidos?envio=" + encodeURIComponent("Mitre 456")), { ip: "9.9.9.9" });
  assert.equal(ultimo.status, 429);
});

test("cupo por producto: no se vende de más y la disponibilidad se actualiza", async () => {
  const { post, get } = await setup();
  assert.equal((await post(pedido({ items: [torta(2)] }))).status, 201);
  assert.equal((await get("dia=" + FUT)).body.productos.ptorta01, 1);
  const r = await post(pedido({ items: [torta(2)] }));
  assert.equal(r.status, 409);
  assert.match(r.body.error, /quedan 1/);
  assert.equal((await post(pedido({ items: [torta(1)] }))).status, 201);
  assert.match((await post(pedido({ items: [torta(1)] }))).body.error, /se agotó/);
  assert.equal((await get("dia=" + FUT2)).body.productos.ptorta01, 3); // otro día, cupo completo
});

test("cupo por franja y por día", async () => {
  const { post } = await setup({
    cupoDia: 3,
    franjas: [{ id: "manana01", desde: "10:00", hasta: "13:00", cupo: 2 }, { id: "tarde001", desde: "17:00", hasta: "20:00" }],
  });
  assert.equal((await post(pedido())).status, 201);
  assert.equal((await post(pedido())).status, 201);
  assert.match((await post(pedido())).body.error, /franja/);
  assert.equal((await post(pedido({ franja: "tarde001" }))).status, 201);
  assert.match((await post(pedido({ franja: "tarde001" }))).body.error, /lugares/);
});

test("compras simultáneas: con 3 tortas de cupo y 10 personas a la vez, se venden exactamente 3", async () => {
  const { post, stores } = await setup();
  const rs = await Promise.all(Array.from({ length: 10 }, () => post(pedido({ items: [torta(1)] }))));
  assert.equal(rs.filter((r) => r.status === 201).length, 3);
  assert.equal(rs.filter((r) => r.status === 409).length, 7);
  assert.deepEqual((await readLedger(stores, FUT)).productos, { ptorta01: 3 });
});

test("el libro de cupos resiste escrituras cruzadas (reintenta con etag)", async () => {
  const stores = fakeStores();
  await seed(stores, { cupoDia: 50 });
  const [cfg, products] = [await loadConfig(stores), await loadProducts(stores)];
  const rs = await Promise.all(Array.from({ length: 30 }, () => reserveCapacity(stores, cfg, products, FUT, { franja: "manana01", units: { pmedia01: 2 } })));
  assert.ok(rs.every((r) => r.ok));
  const l = await readLedger(stores, FUT);
  assert.deepEqual(l, { pedidos: 30, franjas: { manana01: 30 }, productos: { pmedia01: 60 } });
});

test("ráfaga de pedidos desde la misma red: el tope diario se respeta aunque lleguen a la vez", async () => {
  const { post } = await setup();
  const rs = await Promise.all(Array.from({ length: MAX_PER_IP_PER_DAY * 3 }, () => post(pedido(), "8.8.8.8")));
  assert.equal(rs.filter((r) => r.status === 201).length, MAX_PER_IP_PER_DAY);
  assert.equal(rs.filter((r) => r.status === 429).length, MAX_PER_IP_PER_DAY * 2);
});

test("los pedidos rechazados por cupo no gastan el tope diario de la red", async () => {
  const { post } = await setup();
  const rs = await Promise.all(Array.from({ length: 4 }, () => post(pedido({ items: [torta(1)] }), "6.6.6.6")));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 201, 201, 409]); // 3 tortas de cupo
  for (let i = 0; i < MAX_PER_IP_PER_DAY - 3; i++) assert.equal((await post(pedido(), "6.6.6.6")).status, 201);
  assert.equal((await post(pedido(), "6.6.6.6")).status, 429);
});

test("consultas al mapa a la vez: el tope diario se respeta", async () => {
  const { h } = await setup({}, { geo });
  const rs = await Promise.all(Array.from({ length: MAX_GEO_PER_IP_PER_DAY + 20 }, () =>
    h(new Request("http://x/api/pedidos?envio=" + encodeURIComponent("Mitre 456")), { ip: "5.5.5.5" })));
  assert.equal(rs.filter((r) => r.status === 429).length, 20);
});

test("los códigos de pedido no se repiten", async () => {
  const stores = fakeStores();
  await seed(stores);
  const [cfg, products] = [await loadConfig(stores), await loadProducts(stores)];
  const { value } = validateOrder(pedido(), cfg, products);
  const codes = new Set();
  for (let i = 0; i < 60; i++) codes.add((await createOrder(stores, cfg, products, value)).rec.code);
  assert.equal(codes.size, 60);
});

test("tope diario por dispositivo", async () => {
  const { post } = await setup();
  for (let i = 0; i < MAX_PER_IP_PER_DAY; i++) assert.equal((await post(pedido(), "7.7.7.7")).status, 201);
  const r = await post(pedido(), "7.7.7.7");
  assert.equal(r.status, 429);
  assert.equal((await post(pedido(), "8.8.8.8")).status, 201);
});

test("datos inválidos o enormes se rechazan sin romper", async () => {
  const { h, post } = await setup();
  assert.equal((await post({ ...pedido(), website: "http://spam" })).status, 400);
  const big = await h(new Request("http://x/api/pedidos", { method: "POST", body: "x".repeat(20000) }), { ip: "1" });
  assert.equal(big.status, 413);
  const malo = await h(new Request("http://x/api/pedidos", { method: "POST", body: "{no es json" }), { ip: "1" });
  assert.equal(malo.status, 400);
  assert.equal((await h(new Request("http://x/api/pedidos", { method: "DELETE" }))).status, 405);
  assert.equal((await h(new Request("http://x/api/pedidos?dia=hoy"))).status, 400);
});

test("tienda cerrada: no toma pedidos y lo explica", async () => {
  const { post, get } = await setup({ abierto: false, avisoCerrado: "Volvemos el lunes" });
  assert.equal((await get("config")).body.abierto, false);
  const r = await post(pedido());
  assert.equal(r.status, 400);
  assert.match(r.body.error, /lunes/);
});

// ---------- Envío medido con el GPS del celular ----------
const reverse = async () => "Mitre 456, Bariloche";
const gpsCerca = { lat: -41.1435, lng: -71.3103 }; // ~1,2 km del local
const gpsLejos = { lat: -41.3, lng: -71.3103 }; // ~18,6 km

test("GPS: la tienda calcula el envío con la ubicación del cliente y muestra su dirección", async () => {
  const { get } = await setup({}, { geo, reverse });
  const q = (v) => get("envioGps=" + v);
  let r = await q(`${gpsCerca.lat},${gpsCerca.lng}`);
  assert.deepEqual([r.status, r.body.km, r.body.precio, r.body.fuera, r.body.label], [200, 1.2, 2000, false, "Mitre 456, Bariloche"]);
  assert.deepEqual(r.body.gps, gpsCerca);
  r = await q(`${gpsLejos.lat},${gpsLejos.lng}`);
  assert.deepEqual([r.body.fuera, r.body.precio], [true, null]);
});

test("GPS: coordenadas inventadas o fuera de Argentina se rechazan", async () => {
  const { get } = await setup({}, { geo, reverse });
  for (const v of ["51.5,-0.12", "0,0", "abc,def", "-41.1", "", ",", "-41.1;-71.3", "NaN,NaN", "-41.1,Infinity"]) {
    assert.equal((await get("envioGps=" + encodeURIComponent(v))).status, 400, v);
  }
});

test("GPS: el pedido usa la distancia medida por el servidor con esas coordenadas, y queda marcado", async () => {
  const { post, stores } = await setup({}, { geo, reverse });
  const r = await post(envio({ direccion: "Mitre 456 piso 3 B", gps: gpsCerca }));
  assert.equal(r.status, 201);
  const found = await findOrder(stores, r.body.pedido.code);
  assert.equal(found.rec.zona.km, 1.2);
  assert.equal(found.rec.zona.n, "1,2 km · por GPS");
  assert.equal(found.rec.zona.precio, undefined);
  assert.equal(found.rec.direccion, "Mitre 456 piso 3 B");
  assert.equal(found.rec.envio, 2000, "el costo sale del tramo, no de lo que mande el navegador");
});

test("GPS: no sirve para colarse: coordenadas falsas, lejanas o sin dirección escrita no pasan", async () => {
  const { post } = await setup({}, { geo, reverse });
  assert.equal((await post(envio({ gps: { lat: 51.5, lng: -0.12 } }))).status, 400);
  assert.equal((await post(envio({ gps: { lat: "x", lng: 1 } }))).status, 400);
  assert.equal((await post(envio({ gps: { lat: [-41.14], lng: -71.31 } }))).status, 400);
  let r = await post(envio({ gps: gpsLejos }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /llegamos hasta 6 km/);
  r = await post(envio({ direccion: "", gps: gpsCerca }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /dirección de entrega/);
  // un retiro ignora el GPS y no cambia nada
  assert.equal((await post(pedido({ gps: gpsCerca }))).status, 201);
});

// Envío por barrio: el vendedor carga la lista; no se consulta ningún mapa
const ENVIO_BARRIOS = { enabled: true, metodo: "barrios", barrios: [{ id: "bcentro1", n: "Centro", precio: 1500 }, { id: "bnorte01", n: "Barrio Norte", precio: 3000 }, { id: "bcerca01", n: "Cerca", precio: 0 }], gratisDesde: 30000, nota: "" };

test("envío por barrio: el servidor cobra el precio del barrio y no consulta el mapa", async () => {
  let consultas = 0;
  const contar = async (...a) => { consultas++; return geo(...a); };
  const { post, get, stores } = await setup({ envio: ENVIO_BARRIOS }, { geo: contar });
  // La tienda recibe la lista (ordenada) para armar el selector
  const pub = (await get("config")).body.envio;
  assert.equal(pub.metodo, "barrios");
  assert.deepEqual(pub.barrios.map((b) => [b.n, b.precio]), [["Barrio Norte", 3000], ["Centro", 1500], ["Cerca", 0]]);
  // Pedido por barrio: precio del barrio, barrio y dirección guardados, piso pegado a la dirección
  const r = await post(pedido({ modo: "envio", barrio: "bcentro1", direccion: "Mitre 456", piso: "Piso 3, depto B" }));
  assert.equal(r.status, 201, r.body.error);
  assert.equal(r.body.pedido.envio, 1500);
  assert.equal(r.body.pedido.total, 7500);
  assert.equal(r.body.pedido.direccion, "Mitre 456 · Piso 3, depto B");
  const found = await findOrder(stores, r.body.ref.split(".")[0]);
  assert.equal(found.rec.zona.n, "Centro");
  // Lo que mande el navegador no cambia el precio
  assert.equal((await post(pedido({ modo: "envio", barrio: "bnorte01", direccion: "Mitre 456", km: 0.1, envio: 0, zona: "gratis" }))).body.pedido.envio, 3000);
  assert.equal((await post(pedido({ modo: "envio", barrio: "bcerca01", direccion: "Mitre 456" }))).body.pedido.envio, 0);
  assert.equal((await post(pedido({ modo: "envio", barrio: "bnorte01", direccion: "Mitre 456", items: [torta(2)] }))).body.pedido.envio, 0, "gratis desde $30.000");
  assert.equal(consultas, 0, "por barrio no se consulta el mapa");
});

test("envío por barrio: sin barrio, con un barrio inventado o sin dirección no se crea el pedido", async () => {
  const { post, get } = await setup({ envio: ENVIO_BARRIOS }, { geo });
  for (const extra of [{}, { barrio: "" }, { barrio: "bnoexiste" }, { barrio: { id: "bcentro1" } }, { barrio: 12345 }]) {
    const r = await post(pedido({ modo: "envio", direccion: "Mitre 456", ...extra }));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.match(r.body.error, /barrio/);
  }
  for (const direccion of ["", "asdfg", "Centro"]) {
    const r = await post(pedido({ modo: "envio", barrio: "bcentro1", direccion }));
    assert.equal(r.status, 400, direccion);
    assert.match(r.body.error, /calle y número/);
  }
  // Un retiro sigue andando igual
  assert.equal((await post(pedido({ barrio: "bcentro1" }))).status, 201);
  // Los cálculos por mapa quedan apagados: no se gasta ninguna consulta
  assert.match((await get("envio=" + encodeURIComponent("Mitre 456"))).body.error, /por barrio/);
  assert.match((await get("envioGps=-41.14,-71.31")).body.error, /por barrio/);
});

test("envío por distancia: un barrio mandado por el navegador no sirve para pagar menos", async () => {
  const { post } = await setup({}, { geo });
  const r = await post(envio({ barrio: "bcentro1" }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pedido.envio, 4000);
});

test("dirección: sin calle y número no se confirma el pedido ni se gasta una consulta al mapa", async () => {
  let consultas = 0;
  const contador = async (...a) => { consultas++; return geo(...a); };
  const { post, get } = await setup({}, { geo: contador, reverse });
  for (const direccion of ["", "asdfg", "Mitre", "Ubicación marcada (-41.1335, -71.3103)"]) {
    for (const extra of [{}, { gps: gpsCerca }]) {
      const r = await post(envio({ direccion, ...extra }));
      assert.equal(r.status, 400, direccion + " " + JSON.stringify(extra));
      assert.match(r.body.error, /calle y número/);
    }
    assert.equal((await get("envio=" + encodeURIComponent(direccion))).status, 400, direccion);
  }
  assert.equal(consultas, 0, "no se consultó el mapa con direcciones que no sirven");
  // Con calle y número, y con el piso/depto aparte, el pedido entra y el piso queda en la dirección
  const { post: post2, stores } = await setup({}, { geo, reverse });
  const r = await post2(envio({ direccion: "Mitre 456", piso: "Piso 3, depto B" }));
  assert.equal(r.status, 201);
  assert.equal((await findOrder(stores, r.body.pedido.code)).rec.direccion, "Mitre 456 · Piso 3, depto B");
});

test("mapa: la tienda avisa cuando la dirección es aproximada", async () => {
  const { get } = await setup({}, { geo: async () => ({ lat: -41.1435, lng: -71.3103, label: "Granada, Bariloche", aprox: true }) });
  const r = await get("envio=" + encodeURIComponent("Nueva Granada 222"));
  assert.equal(r.body.aprox, true);
});
