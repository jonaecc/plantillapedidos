import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CONFIG, addDays, applyToLedger, capacityError, direccionCompleta, dowOf, efectivoOfrecido, emptyLedger, exigeSena, franjasDelDia, metodosActivos, modosSinPago, normalizeConfig,
  normalizeProduct, normalizeProducts, orderDays, produccion, productBlock, remaining, todayAR, upfront, validateOrder, waDigits,
} from "../public/shared/rules.mjs";
import { CONFIG, PRODUCTS, senaEn } from "./helpers.mjs";

// Lunes 2 de marzo de 2026, 12:00 en Argentina
const NOW = new Date("2026-03-02T12:00:00-03:00");
const cfgOf = (extra = {}) => normalizeConfig({ ...structuredClone(CONFIG), ...extra }, { now: NOW }).config;
const prods = () => normalizeProducts(PRODUCTS);
const base = (extra = {}) => ({
  modo: "retiro", date: "2026-03-04", franja: "manana01", name: "Ana Pérez", phone: "2944 12-3456", metodo: "efectivo",
  items: [{ pid: "pmedia01", qty: 2 }], ...extra,
});
const val = (b, o = {}) => validateOrder(b, o.cfg || cfgOf(), o.products || prods(), { now: NOW, ...o });

// ---------- Configuración ----------
test("la configuración por defecto es válida y se normaliza sin errores", () => {
  const { config, errors } = normalizeConfig(DEFAULT_CONFIG, { strict: true });
  assert.deepEqual(errors, []);
  assert.ok(config.franjas.length >= 1);
  assert.ok(config.retiro.enabled);
});

test("normalizeConfig estricto: detecta datos que romperían la tienda", () => {
  const errs = (extra) => normalizeConfig({ ...structuredClone(CONFIG), ...extra }, { strict: true, now: NOW }).errors;
  assert.match(errs({ franjas: [{ desde: "13:00", hasta: "10:00" }] }).join(), /franja/);
  assert.match(errs({ envio: { ...CONFIG.envio, tramos: [] } }).join(), /tramo/);
  assert.match(errs({ envio: { ...CONFIG.envio, origen: null } }).join(), /ubicá la dirección de tu local/);
  assert.match(errs({ retiro: { enabled: false }, envio: { enabled: false } }).join(), /retiro, el envío/);
  assert.match(errs({ pago: { mp: { enabled: false }, transferencia: { enabled: false }, efectivo: { retiro: false, envio: false } } }).join(), /forma de pago/);
  assert.match(errs({ pago: { ...CONFIG.pago, transferencia: { enabled: true, alias: "a b" } } }).join(), /alias/);
  assert.match(errs({ pago: { ...CONFIG.pago, transferencia: { enabled: true, cbu: "123" } } }).join(), /CBU/);
  assert.match(errs({ reminders: { enabled: true, email: "no-es-correo" } }).join(), /correo/);
  assert.match(errs({ closedDays: [0, 1, 2, 3, 4, 5, 6] }).join(), /7 días/);
  assert.match(errs({ waNumber: "12" }).join(), /WhatsApp/);
});

test("normalizeConfig: limpia textos, ids repetidos y fechas cerradas pasadas", () => {
  const c = cfgOf({
    salon: "  <b>Mi</b>   Negocio ",
    franjas: [{ id: "aaaaaa1", desde: "10:00", hasta: "12:00" }, { id: "aaaaaa1", desde: "08:00", hasta: "09:00" }],
    cerrados: [{ date: "2026-01-01" }, { date: "2026-03-10", motivo: "Feriado" }, { date: "2026-03-10" }],
  });
  assert.equal(c.salon, "b Mi /b Negocio");
  assert.equal(new Set(c.franjas.map((f) => f.id)).size, 2);
  assert.equal(c.franjas[0].desde, "08:00"); // ordenadas
  assert.deepEqual(c.cerrados, [{ date: "2026-03-10", motivo: "Feriado" }]);
});

test("normalizeProduct: valores por defecto, opciones y temporada", () => {
  const { product } = normalizeProduct({ n: "Pan", price: "1500.4", opciones: [{ n: "Tamaño", choices: [{ n: "Chico" }, { n: "chico" }, { n: "Grande", d: 500 }] }] });
  assert.equal(product.price, 1500);
  assert.equal(product.activo, true);
  assert.equal(product.opciones[0].choices.length, 2); // sin repetidos
  assert.equal(product.opciones[0].req, true);
  assert.match(product.id, /^p[a-z0-9]{9}$/);
  const bad = normalizeProduct({ n: "X", desde: "2026-05-10", hasta: "2026-05-01" }, { strict: true });
  assert.ok(bad.errors.length >= 2);
});

// ---------- Fechas y franjas ----------
test("orderDays: respeta hora de corte, días cerrados y fechas puntuales", () => {
  const c = cfgOf({ closedDays: [0], cerrados: [{ date: "2026-03-05" }] });
  const d = orderDays(c, NOW);
  assert.equal(d[0], "2026-03-03"); // mañana: todavía no son las 20 hs
  assert.ok(!d.includes("2026-03-02")); // hoy no (corte 1 día antes)
  assert.ok(!d.includes("2026-03-05")); // feriado cargado
  assert.ok(!d.includes("2026-03-08")); // domingo
  assert.equal(d.at(-1), addDays("2026-03-02", 14));
  const tarde = orderDays(c, new Date("2026-03-02T20:30:00-03:00"));
  assert.equal(tarde[0], "2026-03-04"); // pasadas las 20, mañana ya cerró
});

test("franjasDelDia: filtra por tipo de entrega y por día de la semana", () => {
  const c = cfgOf({
    franjas: [
      { id: "soloret1", desde: "10:00", hasta: "12:00", tipo: "retiro" },
      { id: "soloenv1", desde: "18:00", hasta: "21:00", tipo: "envio", dias: [5, 6] },
    ],
  });
  assert.deepEqual(franjasDelDia(c, "2026-03-04", "retiro", NOW).map((f) => f.id), ["soloret1"]);
  assert.deepEqual(franjasDelDia(c, "2026-03-04", "envio", NOW).map((f) => f.id), []); // miércoles
  assert.deepEqual(franjasDelDia(c, "2026-03-06", "envio", NOW).map((f) => f.id), ["soloenv1"]); // viernes
});

test("productBlock: días, temporada, agotado y anticipación propia", () => {
  const c = cfgOf();
  const p = (extra) => normalizeProduct({ n: "X", ...extra }).product;
  assert.equal(productBlock(c, p({}), "2026-03-03", NOW), null);
  assert.match(productBlock(c, p({ dias: [6] }), "2026-03-03", NOW), /ese día/);
  assert.equal(productBlock(c, p({ dias: [6] }), "2026-03-07", NOW), null);
  assert.match(productBlock(c, p({ desde: "2026-03-10" }), "2026-03-04", NOW), /todavía/);
  assert.match(productBlock(c, p({ hasta: "2026-03-03" }), "2026-03-04", NOW), /temporada/);
  assert.match(productBlock(c, p({ agotado: ["2026-03-04"] }), "2026-03-04", NOW), /agotado/);
  assert.match(productBlock(c, p({ anticipacion: 3 }), "2026-03-04", NOW), /3 días/);
  assert.equal(productBlock(c, p({ anticipacion: 3 }), "2026-03-05", NOW), null); // corte: 2/3 a las 20
  assert.match(productBlock(c, p({ activo: false }), "2026-03-05", NOW), /no disponible/);
});

// ---------- Validación de pedidos ----------
test("validateOrder: calcula precios en el servidor (opciones, envío) e ignora lo que mande el navegador", () => {
  const { value, error } = val(base({
    modo: "envio", direccion: "Mitre 456", total: 1, price: 1, km: 0.1,
    items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Frutilla" }], mensaje: "Feliz cumple <Juli>", unit: 1 }, { pid: "pmedia01", qty: 1 }],
  }), { km: 2.5 });
  assert.equal(error, undefined);
  assert.equal(value.items[0].unit, 22000);
  assert.equal(value.items[0].mensaje, "Feliz cumple Juli");
  assert.equal(value.subtotal, 28000);
  assert.equal(value.envio, 2000);
  assert.equal(value.total, 30000);
  assert.deepEqual(value.units, { ptorta01: 1, pmedia01: 1 });
  // Envío gratis desde $30.000
  const g = val(base({ modo: "envio", direccion: "Mitre 456", items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] }), { km: 2.5 });
  assert.equal(g.value.envio, 0);
});

test("dirección de envío: exige calle y número (o s/n) y deja el piso/depto aparte", () => {
  const ok = ["Mitre 456", "Mitre 456, Bariloche", "Ruta 40 km 3", "Camino viejo s/n", "Camino viejo S/N, Dina Huapi", "Barrio Norte sin número"];
  for (const d of ok) assert.equal(direccionCompleta(d), true, d);
  // Sin letras, sin número, demasiado corta o vacía: no alcanza para que llegue un pedido
  const mal = ["", "   ", "asdfg", "Mitre", "12345", "Ubicación", "x", null, undefined];
  for (const d of mal) assert.equal(direccionCompleta(d), false, String(d));
  // El pedido con GPS o sin él no se confirma si la dirección no sirve
  for (const d of ["", "asdfg", "Mitre"]) assert.match(val(base({ modo: "envio", direccion: d }), { km: 2 }).error, /calle y número/);
  // El piso/depto se pega a la dirección en el pedido y no cambia la distancia ni el precio
  const sin = val(base({ modo: "envio", direccion: "Mitre 456" }), { km: 2.5 }).value;
  const con = val(base({ modo: "envio", direccion: "Mitre 456", piso: "Piso 3, depto B" }), { km: 2.5 }).value;
  assert.equal(sin.direccion, "Mitre 456");
  assert.equal(con.direccion, "Mitre 456 · Piso 3, depto B");
  assert.equal(con.envio, sin.envio);
  // En un retiro la dirección y el piso no se piden ni se guardan
  assert.equal(val(base({ direccion: "", piso: "Piso 3" })).value.direccion, "");
});

// ---------- Envío por barrio ----------
const ENVIO_BARRIOS = { enabled: true, metodo: "barrios", barrios: [{ id: "bcentro1", n: "Centro", precio: 1500 }, { id: "bnorte01", n: "Barrio Norte", precio: 3000 }, { id: "bcerca01", n: "Cerca", precio: 0 }], gratisDesde: 30000, nota: "" };

test("envío por barrio: se normaliza la lista, se detecta el método y no hace falta ubicar el local", () => {
  const cfg = (envio, strict = true) => normalizeConfig({ ...structuredClone(CONFIG), envio }, { strict, now: NOW });
  // Nombres con espacios de más, precio como texto, nombre repetido (sin importar mayúsculas), barrio sin nombre e id repetido
  const sucio = [{ id: "bcentro1", n: "Centro", precio: 1500 }, { n: "  Barrio   Norte ", precio: "3000" }, { id: "bcentro1", n: "Otro barrio", precio: 1 }, { n: "centro", precio: 5 }, { n: "", precio: 9 }];
  const estricto = cfg({ enabled: true, metodo: "barrios", barrios: sucio });
  assert.match(estricto.errors.join(), /mismo nombre/);
  assert.match(estricto.errors.join(), /necesita un nombre/);
  const { barrios } = estricto.config.envio;
  assert.deepEqual(barrios.map((b) => b.n), ["Barrio Norte", "Centro", "Otro barrio"], "ordenados por nombre y sin repetidos");
  assert.equal(barrios.find((b) => b.n === "Barrio Norte").precio, 3000);
  assert.equal(new Set(barrios.map((b) => b.id)).size, 3, "cada barrio tiene su propio id");
  assert.equal(cfg({ enabled: true, metodo: "barrios", barrios: sucio }, false).errors.length, 0, "sin modo estricto se corrige en silencio");
  // Por barrio no hace falta ubicar el local ni cargar tramos
  const ok = cfg(ENVIO_BARRIOS);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.config.envio.enabled, true);
  // Sin ningún barrio no se puede ofrecer envío
  const vacio = cfg({ enabled: true, metodo: "barrios", barrios: [] });
  assert.match(vacio.errors.join(), /al menos un barrio/);
  assert.equal(vacio.config.envio.enabled, false);
  // Método: lo elegido; si nunca eligió, se respeta lo que ya tenía (distancia) y, si no había nada, barrios
  assert.equal(normalizeConfig(CONFIG).config.envio.metodo, "distancia");
  assert.equal(normalizeConfig({}).config.envio.metodo, "barrios");
  assert.equal(cfg({ ...CONFIG.envio, metodo: "distancia", barrios: ENVIO_BARRIOS.barrios }).config.envio.metodo, "distancia");
});

test("envío por barrio: el precio sale de la lista del vendedor, no del navegador", () => {
  const c = cfgOf({ envio: ENVIO_BARRIOS });
  const e = (extra, o = {}) => val(base({ modo: "envio", direccion: "Mitre 456", ...extra }), { cfg: c, ...o });
  const centro = e({ barrio: "bcentro1" });
  assert.equal(centro.error, undefined);
  assert.equal(centro.value.envio, 1500);
  assert.equal(centro.value.total, 12000 + 1500);
  assert.deepEqual(centro.value.zona, { id: "bcentro1", n: "Centro", km: undefined });
  assert.equal(e({ barrio: "bcerca01" }).value.envio, 0, "un barrio sin costo es gratis");
  // Lo que mande el navegador (distancia, precio, zona) no cambia el cobro, y no hace falta medir nada
  assert.equal(e({ barrio: "bnorte01", km: 0.1, precio: 0, zona: "gratis" }, { km: 0.1 }).value.envio, 3000);
  // Envío gratis desde cierto monto
  const grande = e({ barrio: "bnorte01", items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }] });
  assert.equal(grande.value.envio, 0);
  // Sin barrio, con un barrio que no existe o sin dirección, no pasa
  assert.match(e({}).error, /barrio/);
  assert.match(e({ barrio: "bnoexiste" }).error, /barrio/);
  assert.match(e({ barrio: "bcentro1", direccion: "" }).error, /calle y número/);
  // Piso/depto queda pegado a la dirección
  assert.equal(e({ barrio: "bcentro1", piso: "Piso 3, depto B" }).value.direccion, "Mitre 456 · Piso 3, depto B");
  // En un retiro el barrio no se pide
  assert.equal(val(base({ barrio: "" }), { cfg: c }).error, undefined);
  // Si el negocio cobra por distancia, un barrio mandado por el navegador no sirve para pagar menos
  assert.match(val(base({ modo: "envio", direccion: "Mitre 456", barrio: "bcentro1" })).error, /calcular la distancia/);
});

test("validateOrder: rechaza pedidos incompletos o inválidos con mensajes claros", () => {
  const e = (b, o) => val(b, o).error;
  assert.match(e(base({ website: "spam" })), /inválidos/);
  assert.match(e(base({ modo: "volando" })), /retirás/);
  assert.match(e(base({ date: "2026-03-02" })), /fecha/);
  assert.match(e(base({ franja: "nada" })), /franja/);
  assert.match(e(base({ items: [] })), /vacío/);
  assert.match(e(base({ items: [{ pid: "noexiste", qty: 1 }] })), /ya no está/);
  assert.match(e(base({ items: [{ pid: "ptorta01", qty: 1 }] })), /elegí sabor/);
  assert.match(e(base({ items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Limón" }] }] })), /ya no existe/);
  assert.match(e(base({ items: [{ pid: "ptorta01", qty: 3, opts: [{ g: "Sabor", c: "Chocolate" }] }] })), /entre 1 y 2/);
  assert.match(e(base({ items: [{ pid: "ptorta01", qty: 2, opts: [{ g: "Sabor", c: "Chocolate" }] }, { pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Frutilla" }] }] })), /hasta 2/);
  assert.match(e(base({ items: [{ pid: "pespec01", qty: 1 }] })), /anticipación/);
  assert.match(e(base({ items: [{ pid: "psabad01", qty: 1 }] })), /ese día/);
  assert.match(e(base({ modo: "envio" })), /dirección/);
  assert.match(e(base({ modo: "envio", direccion: "x" }), { km: 2 }), /dirección/);
  assert.match(e(base({ modo: "envio", direccion: "Mitre 456" })), /calcular la distancia/);
  assert.match(e(base({ modo: "envio", direccion: "Mitre 456" }), { km: 9.5 }), /9,5 km.*hasta 6 km/);
  assert.match(e(base({ name: "A" })), /nombre/);
  assert.match(e(base({ phone: "123" })), /WhatsApp/);
  assert.match(e(base({ metodo: "mercadopago" })), /forma de pago/); // Mercado Pago no está activado
  assert.match(e(base(), { cfg: cfgOf({ minimo: 50000 }) }), /mínima/);
  assert.match(e(base(), { cfg: cfgOf({ politica: "Sin cambios." }) }), /condiciones/);
  assert.equal(e(base({ acepta: true }), { cfg: cfgOf({ politica: "Sin cambios." }) }), undefined);
  assert.match(e(base(), { cfg: cfgOf({ abierto: false, avisoCerrado: "Vacaciones hasta el 10" }) }), /Vacaciones/);
});

test("validateOrder manual (panel): permite hoy y pasada la hora de corte, pero no días cerrados", () => {
  const c = cfgOf({ closedDays: [0] });
  assert.equal(val(base({ date: "2026-03-02" }), { cfg: c, manual: true }).error, undefined);
  assert.equal(val(base({ date: "2026-03-02", items: [{ pid: "pespec01", qty: 1 }] }), { cfg: c, manual: true }).error, undefined);
  assert.match(val(base({ date: "2026-03-08" }), { cfg: c, manual: true }).error, /fecha/);
  assert.match(val(base({ date: "2026-03-01" }), { cfg: c, manual: true }).error, /fecha/);
});

test("Mercado Pago solo se ofrece si está activado y además conectado", () => {
  const c = cfgOf({ pago: { ...CONFIG.pago, mp: { enabled: true } } });
  assert.deepEqual(metodosActivos(c, false), ["transferencia", "efectivo"]);
  assert.deepEqual(metodosActivos(c, true), ["mercadopago", "transferencia", "efectivo"]);
  assert.match(val(base({ metodo: "mercadopago" }), { cfg: c, mpReady: false }).error, /forma de pago/);
  assert.equal(val(base({ metodo: "mercadopago" }), { cfg: c, mpReady: true }).error, undefined);
});

test("upfront: total, seña redondeada a $100 y nada en efectivo", () => {
  const total = cfgOf();
  const sena = cfgOf({ pago: { ...CONFIG.pago, sena: senaEn(30) } });
  assert.equal(upfront(total, "mercadopago", 12345, "retiro"), 12345);
  assert.equal(upfront(sena, "mercadopago", 12345, "retiro"), 3700);
  assert.equal(upfront(sena, "transferencia", 100, "envio"), 100);
  assert.equal(upfront(sena, "efectivo", 50000, "retiro"), 0);
  assert.equal(upfront(sena, "mercadopago", 0, "retiro"), 0);
});

test("la seña se configura por tipo de pedido: retiro y envío son independientes", () => {
  const soloEnvio = cfgOf({ pago: { ...CONFIG.pago, sena: senaEn(30, { modos: ["envio"] }) } });
  assert.equal(exigeSena(soloEnvio, "retiro", 20000), false);
  assert.equal(exigeSena(soloEnvio, "envio", 20000), true);
  assert.equal(upfront(soloEnvio, "transferencia", 20000, "retiro"), 20000);
  assert.equal(upfront(soloEnvio, "transferencia", 20000, "envio"), 6000);
  // El efectivo de retiro sigue ofrecido; el de envío no (ese tipo de pedido exige seña)
  assert.equal(efectivoOfrecido(soloEnvio, "retiro", 20000), true);
  assert.equal(efectivoOfrecido(soloEnvio, "envio", 20000), false);
  assert.deepEqual(metodosActivos(soloEnvio, true, "retiro", 20000), ["transferencia", "efectivo"]);
  assert.deepEqual(metodosActivos(soloEnvio, true, "envio", 20000), ["transferencia"]);
  // Sin tipo de pedido: lista general (efectivo si algún tipo lo permite)
  assert.deepEqual(metodosActivos(soloEnvio), ["transferencia", "efectivo"]);
});

test("pagar al recibir (envío) se puede desactivar sin tocar pagar al retirar", () => {
  const c = cfgOf({ pago: { ...CONFIG.pago, efectivo: { retiro: true, envio: false } } });
  assert.equal(efectivoOfrecido(c, "retiro", 5000), true);
  assert.equal(efectivoOfrecido(c, "envio", 5000), false);
  assert.equal(val(base({ metodo: "efectivo" }), { cfg: c }).error, undefined);
  assert.match(val(base({ modo: "envio", direccion: "Mitre 456", metodo: "efectivo" }), { cfg: c, km: 2.5 }).error, /forma de pago/);
  assert.equal(val(base({ modo: "envio", direccion: "Mitre 456", metodo: "transferencia" }), { cfg: c, km: 2.5 }).error, undefined);
});

test("normalizeConfig: efectivo y seña van por tipo de pedido y lo que falta toma el valor predeterminado", () => {
  // Sin configuración de pagos: efectivo en los dos tipos de pedido y sin seña
  const nueva = normalizeConfig({}, { now: NOW }).config.pago;
  assert.deepEqual(nueva.efectivo, { retiro: true, envio: true });
  assert.deepEqual(nueva.sena, { retiro: { enabled: false, percent: 50, desde: 0 }, envio: { enabled: false, percent: 50, desde: 0 } });
  // Solo se indica uno de los dos: el otro queda como viene por defecto
  const parcial = normalizeConfig({ ...structuredClone(CONFIG), pago: { ...CONFIG.pago, efectivo: { retiro: false } } }, { now: NOW }).config.pago;
  assert.deepEqual(parcial.efectivo, { retiro: false, envio: true });
  // Los campos del formato anterior (efectivo.enabled, adelanto) ya no se leen
  const viejo = normalizeConfig({ ...structuredClone(CONFIG), pago: { transferencia: CONFIG.pago.transferencia, adelanto: { modo: "sena", percent: 40 }, efectivo: { enabled: false } } }, { now: NOW }).config.pago;
  assert.equal(viejo.sena.retiro.enabled, false);
  assert.deepEqual(viejo.efectivo, { retiro: true, envio: true });
});

test("normalizeConfig: con seña en todos los pedidos de un tipo, su efectivo se desactiva (no se puede saltear la seña)", () => {
  const raw = (pago) => ({ ...structuredClone(CONFIG), pago: { ...CONFIG.pago, ...pago } });
  const r = normalizeConfig(raw({ sena: senaEn(50, { modos: ["retiro"] }), efectivo: { retiro: true, envio: true } }), { strict: true, now: NOW });
  assert.match(r.errors.join(), /Pagar al retirar/);
  assert.deepEqual(r.config.pago.efectivo, { retiro: false, envio: true }, "el envío no pide seña: su efectivo no se toca");
  // Una configuración ya guardada así se corrige sola, sin errores
  const guardada = normalizeConfig(raw({ sena: senaEn(50), efectivo: { retiro: true, envio: true } }), { now: NOW });
  assert.deepEqual(guardada.errors, []);
  assert.deepEqual(metodosActivos(guardada.config, true, "retiro", 20000), ["transferencia"]);
  assert.deepEqual(metodosActivos(guardada.config, true, "envio", 20000), ["transferencia"]);
  // Bien configurada: sin errores
  assert.deepEqual(normalizeConfig(raw({ sena: senaEn(50), efectivo: { retiro: false, envio: false } }), { strict: true, now: NOW }).errors, []);
});

test("normalizeConfig: la seña exige Mercado Pago o transferencia, y cada tipo de pedido necesita una forma de pagar", () => {
  const raw = (pago) => ({ ...structuredClone(CONFIG), pago: { ...CONFIG.pago, transferencia: { enabled: false }, mp: { enabled: false }, ...pago } });
  const r = normalizeConfig(raw({ sena: senaEn(50, { modos: ["envio"] }), efectivo: { retiro: true, envio: true } }), { strict: true, now: NOW });
  assert.match(r.errors.join(), /seña en envíos/);
  assert.equal(r.config.pago.sena.envio.enabled, false);
  assert.deepEqual(r.config.pago.efectivo, { retiro: true, envio: true });
  // Sin ninguna forma de pagar un tipo de pedido activo: se avisa y se reactiva su efectivo
  const sin = normalizeConfig(raw({ efectivo: { retiro: false, envio: true } }), { strict: true, now: NOW });
  assert.match(sin.errors.join(), /al menos una forma de pago en pedidos para retirar/);
  assert.equal(sin.config.pago.efectivo.retiro, true);
});

test("seña condicional por tipo de pedido: solo se exige desde el monto indicado", () => {
  const c = cfgOf({ pago: { ...CONFIG.pago, mp: { enabled: true }, sena: senaEn(30, { desde: 10000, modos: ["retiro"] }) } });
  assert.equal(c.pago.sena.retiro.desde, 10000);
  assert.deepEqual(c.pago.efectivo, { retiro: true, envio: true }, "con monto mínimo, el efectivo convive con la seña");
  // Por debajo del monto: se paga como sin seña
  assert.equal(exigeSena(c, "retiro", 9999), false);
  assert.equal(upfront(c, "mercadopago", 9999, "retiro"), 9999);
  assert.deepEqual(metodosActivos(c, true, "retiro", 9999), ["mercadopago", "transferencia", "efectivo"]);
  // Desde el monto: seña, y el efectivo no se ofrece
  assert.equal(exigeSena(c, "retiro", 10000), true);
  assert.equal(upfront(c, "mercadopago", 10000, "retiro"), 3000);
  assert.equal(upfront(c, "efectivo", 20000, "retiro"), 0);
  assert.deepEqual(metodosActivos(c, true, "retiro", 20000), ["mercadopago", "transferencia"]);
  // El envío no pide seña: el monto del retiro no le afecta
  assert.equal(exigeSena(c, "envio", 50000), false);
  assert.deepEqual(metodosActivos(c, true, "envio", 50000), ["mercadopago", "transferencia", "efectivo"]);
  // Monto mínimo fuera de rango se limpia
  const d = (x) => cfgOf({ pago: { ...CONFIG.pago, sena: senaEn(30, { desde: x }), efectivo: { retiro: false, envio: false } } }).pago.sena.retiro.desde;
  assert.deepEqual([d(15000), d(-5), d("abc"), d(undefined)], [15000, 0, 0, 0]);
});

test("validateOrder: el efectivo se acepta o se rechaza según el tipo de pedido y su monto", () => {
  const c = cfgOf({ pago: { ...CONFIG.pago, mp: { enabled: true }, sena: senaEn(30, { desde: 10000, modos: ["retiro"] }) } });
  const medialunas = (qty, extra = {}) => base({ metodo: "efectivo", items: [{ pid: "pmedia01", qty }], ...extra });
  assert.equal(val(medialunas(1), { cfg: c }).error, undefined); // $6.000 < $10.000
  assert.match(val(medialunas(2), { cfg: c }).error, /seña/); // $12.000
  assert.equal(val(base({ metodo: "transferencia", items: [{ pid: "pmedia01", qty: 2 }] }), { cfg: c }).error, undefined);
  // En envío no se pide seña, así que el efectivo sigue disponible aunque el pedido sea grande
  assert.equal(val(medialunas(2, { modo: "envio", direccion: "Mitre 456" }), { cfg: c, km: 2.5 }).error, undefined);
});

test("matriz de cobros: lo que ofrece la tienda es exactamente lo que acepta el servidor, en todas las combinaciones", () => {
  const DESDE = 10000;
  const bits = (n) => [...Array(6)].map((_, i) => !!((n >> i) & 1));
  let evaluadas = 0;
  for (const modo of ["retiro", "envio"]) {
    for (let n = 0; n < 64; n++) {
      const [mp, tr, ef, sena, conDesde, grande] = bits(n);
      if (!sena && conDesde) continue; // el monto mínimo solo existe con seña
      for (const mpReady of mp ? [true, false] : [false]) {
        const raw = { ...structuredClone(CONFIG), pago: { ...CONFIG.pago,
          mp: { enabled: mp },
          transferencia: tr ? { enabled: true, alias: "mi.alias.ok", holder: "Ana" } : { enabled: false },
          efectivo: { retiro: ef, envio: ef },
          sena: { retiro: { enabled: sena, percent: 30, desde: conDesde ? DESDE : 0 }, envio: { enabled: sena, percent: 30, desde: conDesde ? DESDE : 0 } } } };
        const cfg = normalizeConfig(raw, { now: NOW }).config;
        const pedido = (metodo) => base({ modo, metodo, items: [{ pid: "pmedia01", qty: grande ? 2 : 1 }], ...(modo === "envio" ? { direccion: "Mitre 456" } : {}) });
        const val1 = (metodo) => val(pedido(metodo), { cfg, mpReady, km: 2.5 });
        // El total no depende de la forma de pago: se toma de una configuración permisiva
        const total = val(pedido("efectivo"), { km: 2.5 }).value.total;
        const id = `${modo} mp=${+mp} conectado=${+mpReady} transf=${+tr} efectivo=${+ef} seña=${+sena} desde=${conDesde ? DESDE : 0} total=${total}`;
        const ofrece = metodosActivos(cfg, mpReady, modo, total);
        const acepta = ["mercadopago", "transferencia", "efectivo"].filter((m) => !val1(m).error);
        assert.deepEqual(ofrece, acepta, `tienda y servidor no coinciden: ${id}`);
        // El efectivo nunca saltea la seña ni cobra nada al pedir
        const exige = exigeSena(cfg, modo, total);
        assert.ok(!(exige && ofrece.includes("efectivo")), `el efectivo saltea la seña: ${id}`);
        for (const m of ofrece) {
          const a = upfront(cfg, m, total, modo);
          if (m === "efectivo") assert.equal(a, 0, `el efectivo cobra al pedir: ${id}`);
          else if (exige) assert.ok(a > 0 && a < total, `monto de seña incorrecto: ${id}`);
          else assert.equal(a, total, `sin seña se paga el total: ${id}`);
        }
        // Si un pedido se queda sin ninguna opción, se le avisa al vendedor
        if (!ofrece.length) assert.ok(modosSinPago(cfg, mpReady).includes(modo), `sin opciones y sin aviso al vendedor: ${id}`);
        evaluadas++;
      }
    }
  }
  assert.ok(evaluadas >= 100, "se evaluaron todas las combinaciones (" + evaluadas + ")");
});

test("modosSinPago: avisa cuando Mercado Pago desconectado deja un tipo de pedido sin ninguna forma de pago", () => {
  const solo = (pago) => cfgOf({ pago: { ...CONFIG.pago, transferencia: { enabled: false }, mp: { enabled: false }, efectivo: { retiro: false, envio: true }, sena: senaEn(30, { modos: [] }), ...pago } });
  // Solo Mercado Pago activado, y no está conectado: retiro queda sin pago (el envío todavía puede pagarse al recibir)
  const sinMp = solo({ mp: { enabled: true } });
  assert.deepEqual(modosSinPago(sinMp, false), ["retiro"]);
  assert.deepEqual(modosSinPago(sinMp, true), []);
  // Con transferencia activa siempre queda una forma de pagar
  assert.deepEqual(modosSinPago(solo({ mp: { enabled: true }, transferencia: { enabled: true, alias: "mi.alias.ok", holder: "Ana" } }), false), []);
  // Seña desde un monto: el pedido chico puede pagarse en efectivo, pero el grande no tiene cómo pagar la seña
  const conMonto = solo({ mp: { enabled: true }, efectivo: { retiro: true, envio: true }, sena: senaEn(30, { desde: 10000 }) });
  assert.deepEqual(modosSinPago(conMonto, false), ["retiro", "envio"]);
  // Un tipo de pedido desactivado no se avisa
  const sinEnvio = cfgOf({ envio: { ...CONFIG.envio, enabled: false }, pago: { ...CONFIG.pago, transferencia: { enabled: false }, mp: { enabled: true }, efectivo: { retiro: false, envio: false }, sena: senaEn(30, { modos: [] }) } });
  assert.deepEqual(modosSinPago(sinEnvio, false), ["retiro"]);
});

// ---------- Cupos ----------
test("cupos: por día, por franja y por producto; sumar y restar del libro", () => {
  const c = cfgOf({ cupoDia: 2, franjas: [{ id: "manana01", desde: "10:00", hasta: "13:00", cupo: 1 }, { id: "tarde001", desde: "17:00", hasta: "20:00" }] });
  const p = prods();
  let l = emptyLedger();
  const need = (franja, units) => ({ franja, units });
  assert.equal(capacityError(c, p, l, need("manana01", { ptorta01: 3 })), null);
  l = applyToLedger(l, need("manana01", { ptorta01: 2 }));
  assert.match(capacityError(c, p, l, need("manana01", { pmedia01: 1 })), /franja/);
  assert.match(capacityError(c, p, l, need("tarde001", { ptorta01: 2 })), /quedan 1/);
  l = applyToLedger(l, need("tarde001", { ptorta01: 1 }));
  assert.match(capacityError(c, p, l, need("tarde001", { pmedia01: 1 })), /lugares/);
  const r = remaining(c, p, l, "2026-03-04");
  assert.deepEqual({ lleno: r.lleno, m: r.franjas.manana01, t: r.franjas.tarde001, torta: r.productos.ptorta01 }, { lleno: true, m: 0, t: null, torta: 0 });
  l = applyToLedger(l, need("manana01", { ptorta01: 2 }), -1);
  assert.deepEqual(l, { pedidos: 1, franjas: { tarde001: 1 }, productos: { ptorta01: 1 } });
  // nunca baja de cero
  assert.deepEqual(applyToLedger(emptyLedger(), need("x", { a: 3 }), -1), emptyLedger());
});

// ---------- Producción ----------
test("produccion: suma unidades por producto y variante, junta dedicatorias y envíos", () => {
  const o = (code, status, modo, items) => ({ code, status, modo, name: "N" + code, phone: "1", franja: { desde: "10:00", hasta: "13:00" }, zona: { n: "Centro" }, direccion: "Calle 1", items });
  const t = (qty, sabor, mensaje = "") => ({ pid: "ptorta01", n: "Torta", qty, opts: [{ g: "Sabor", c: sabor }], mensaje });
  const r = produccion([
    o("AAAAAA", "confirmado", "retiro", [t(1, "Chocolate", "Feliz cumple"), { pid: "pmedia01", n: "Medialunas", qty: 2, opts: [] }]),
    o("BBBBBB", "pendiente", "envio", [t(2, "Chocolate")]),
    o("CCCCCC", "cancelado", "retiro", [t(5, "Frutilla")]),
  ]);
  assert.equal(r.pedidos, 2);
  assert.equal(r.sinPagar, 1);
  const torta = r.productos.find((p) => p.pid === "ptorta01");
  assert.deepEqual({ q: torta.qty, s: torta.sinPagar, v: torta.variantes }, { q: 3, s: 2, v: [{ txt: "Chocolate", qty: 3 }] });
  assert.equal(torta.mensajes[0].texto, "Feliz cumple");
  assert.deepEqual(r.franjas, [{ franja: "10:00–13:00", retiro: 1, envio: 1 }]);
  assert.equal(r.envios.length, 1);
});

test("waDigits arma el número de WhatsApp argentino", () => {
  assert.equal(waDigits("2944 12-3456"), "5492944123456");
  assert.equal(waDigits("011 5555-1234"), "5491155551234");
  assert.equal(waDigits("+54 9 11 5555 1234"), "5491155551234");
  assert.equal(waDigits("5411 5555 1234"), "5491155551234");
  assert.equal(waDigits(""), "");
});

test("fechas en hora de Argentina sin importar la zona del servidor", () => {
  assert.equal(todayAR(new Date("2026-03-03T02:30:00Z")), "2026-03-02"); // 23:30 del 2 en Argentina
  assert.equal(dowOf("2026-03-02"), 1);
});
