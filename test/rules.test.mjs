import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CONFIG, addDays, applyToLedger, capacityError, dowOf, emptyLedger, franjasDelDia, metodosActivos, normalizeConfig,
  normalizeProduct, normalizeProducts, orderDays, produccion, productBlock, remaining, todayAR, upfront, validateOrder, waDigits,
} from "../public/shared/rules.mjs";
import { CONFIG, PRODUCTS } from "./helpers.mjs";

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
  assert.match(errs({ pago: { mp: { enabled: false }, transferencia: { enabled: false }, efectivo: { enabled: false } } }).join(), /forma de pago/);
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
  const sena = cfgOf({ pago: { ...CONFIG.pago, adelanto: { modo: "sena", percent: 30 } } });
  assert.equal(upfront(total, "mercadopago", 12345), 12345);
  assert.equal(upfront(sena, "mercadopago", 12345), 3700);
  assert.equal(upfront(sena, "transferencia", 100), 100);
  assert.equal(upfront(sena, "efectivo", 50000), 0);
});

test("pagar al retirar con seña: se cobra el porcentaje y la opción se oculta si Mercado Pago no está listo", () => {
  const c = cfgOf({ pago: { ...CONFIG.pago, mp: { enabled: true }, efectivo: { enabled: true, sena: { enabled: true, percent: 30 } } } });
  assert.equal(upfront(c, "efectivo", 12345), 3700);
  assert.equal(upfront(c, "efectivo", 100), 100);
  assert.equal(upfront(c, "efectivo", 0), 0);
  assert.deepEqual(metodosActivos(c, true), ["mercadopago", "transferencia", "efectivo"]);
  assert.deepEqual(metodosActivos(c, false), ["transferencia"]);
  assert.match(val(base({ metodo: "efectivo" }), { cfg: c, mpReady: false }).error, /forma de pago/);
  assert.equal(val(base({ metodo: "efectivo" }), { cfg: c, mpReady: true }).error, undefined);
  // Sin la seña activada, pagar al retirar sigue sin cobrar nada al pedir
  assert.equal(upfront(cfgOf(), "efectivo", 50000), 0);
});

test("normalizeConfig: la seña de pagar al retirar exige Mercado Pago activado", () => {
  const raw = (mp) => ({ ...structuredClone(CONFIG), pago: { ...CONFIG.pago, mp: { enabled: mp }, efectivo: { enabled: true, sena: { enabled: true, percent: 30 } } } });
  const sinMp = normalizeConfig(raw(false), { strict: true, now: NOW });
  assert.match(sinMp.errors.join(), /Mercado Pago/);
  assert.equal(sinMp.config.pago.efectivo.sena.enabled, false);
  const conMp = normalizeConfig(raw(true), { strict: true, now: NOW });
  assert.deepEqual(conMp.errors, []);
  assert.deepEqual(conMp.config.pago.efectivo.sena, { enabled: true, percent: 30 });
  // Una configuración guardada antes de existir la seña queda con la seña apagada
  assert.deepEqual(cfgOf().pago.efectivo.sena, { enabled: false, percent: 30 });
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
