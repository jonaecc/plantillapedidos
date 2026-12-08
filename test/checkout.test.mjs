// Cuentas que usan juntas la tienda, el servidor y el panel: franjas del día, zona y precio del envío, y lo que se ve al confirmar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enviaPorBarrio, envioPorKm, franjasDelDia, franjasQueAplican, normalizeConfig, resumenPedido, zonaDeEnvio } from "../public/shared/rules.mjs";
import { publicConfig } from "../netlify/lib/handler.mjs";
import { CONFIG, PRODUCTS, senaEn } from "./helpers.mjs";

// Lunes 2 de marzo de 2026, 12:00 en Argentina
const NOW = new Date("2026-03-02T12:00:00-03:00");
const cfgOf = (extra = {}) => normalizeConfig({ ...structuredClone(CONFIG), ...extra }, { now: NOW }).config;
const BARRIOS = [{ id: "bcentro1", n: "Centro", precio: 1500 }, { id: "bnorte01", n: "Barrio Norte", precio: 3000 }];
const porBarrio = (extra = {}) => cfgOf({ envio: { enabled: true, metodo: "barrios", barrios: BARRIOS, gratisDesde: 30000, ...extra } });
// La configuración pública que baja a la tienda (con la forma real que tiene en el navegador)
const publica = (cfg, mp = null) => publicConfig(cfg, [], mp, NOW);

test("franjasQueAplican: filtra por día de la semana y por tipo, sin mirar la hora", () => {
  const cfg = cfgOf({ franjas: [
    { id: "manana01", desde: "10:00", hasta: "13:00", tipo: "ambos", cupo: 0, dias: [] },
    { id: "soloenv1", desde: "15:00", hasta: "17:00", tipo: "envio", cupo: 0, dias: [] },
    { id: "solomar1", desde: "18:00", hasta: "20:00", tipo: "ambos", cupo: 0, dias: [2] }, // martes
  ] });
  const ids = (date, modo) => franjasQueAplican(cfg, date, modo).map((f) => f.id);
  assert.deepEqual(ids("2026-03-03", "retiro"), ["manana01", "solomar1"]); // martes, retiro
  assert.deepEqual(ids("2026-03-03", "envio"), ["manana01", "soloenv1", "solomar1"]);
  assert.deepEqual(ids("2026-03-04", "envio"), ["manana01", "soloenv1"]); // miércoles: no está la del martes
  assert.deepEqual(ids("no-es-fecha", "retiro"), []);
  assert.deepEqual(ids(undefined, "retiro"), []);
});

test("franjasDelDia: son las mismas franjas, menos las que ya empezaron", () => {
  const cfg = cfgOf();
  assert.deepEqual(franjasDelDia(cfg, "2026-03-02", "retiro", NOW).map((f) => f.id), ["tarde001"]); // hoy a las 12: la de la mañana ya empezó
  assert.deepEqual(franjasDelDia(cfg, "2026-03-03", "retiro", NOW).map((f) => f.id), franjasQueAplican(cfg, "2026-03-03", "retiro").map((f) => f.id));
});

test("envioPorKm: dice si llegamos y cuánto cuesta, con la configuración que se le pase", () => {
  const { envio } = cfgOf();
  assert.deepEqual(envioPorKm(envio, 2.5), { km: 2.5, kmTxt: "2,5 km", fuera: false, maxKm: 6, maxKmTxt: "6 km", precio: 2000 });
  assert.equal(envioPorKm(envio, 6).precio, 4000);
  const lejos = envioPorKm(envio, 6.1);
  assert.equal(lejos.fuera, true);
  assert.equal(lejos.precio, null);
  // Si el vendedor cambia los precios, la misma distancia cuesta otra cosa (por eso la tienda no guarda el precio)
  const nuevo = { ...envio, tramos: [{ km: 3, precio: 2500 }, { km: 6, precio: 4500 }] };
  assert.equal(envioPorKm(nuevo, 2.5).precio, 2500);
});

test("zonaDeEnvio por barrio: el precio sale de la lista del vendedor", () => {
  const { envio } = porBarrio();
  assert.equal(enviaPorBarrio(envio), true);
  const r = zonaDeEnvio(envio, { barrio: "bnorte01" });
  assert.deepEqual(r.zona, { id: "bnorte01", n: "Barrio Norte", precio: 3000, gratisDesde: 30000 });
  assert.match(zonaDeEnvio(envio, {}).error, /barrio/);
  assert.match(zonaDeEnvio(envio, { barrio: "inventado" }).error, /barrio/);
  assert.match(zonaDeEnvio(envio, { barrio: { id: "bcentro1" } }).error, /barrio/); // un objeto no se toma por un id
  assert.equal(zonaDeEnvio(envio, { barrio: "bcentro1", km: 1 }).zona.precio, 1500); // el km se ignora en este método
});

test("zonaDeEnvio por distancia: tramo según los km; fuera de zona o sin medir no hay envío", () => {
  const { envio } = cfgOf();
  assert.equal(enviaPorBarrio(envio), false);
  assert.deepEqual(zonaDeEnvio(envio, { km: 4.2 }).zona, { id: "km", n: "4,2 km", km: 4.2, precio: 4000, gratisDesde: 30000 });
  assert.equal(zonaDeEnvio(envio, { km: 4.2, porGps: true }).zona.n, "4,2 km · por GPS");
  assert.match(zonaDeEnvio(envio, { km: 9 }).error, /llegamos hasta 6 km/);
  for (const km of [null, undefined, "3", -1, 501, NaN]) assert.match(zonaDeEnvio(envio, { km }).error, /distancia/, `km=${km}`);
  assert.equal(zonaDeEnvio(envio, { barrio: "bcentro1", km: 1 }).zona.id, "km"); // el barrio se ignora en este método
});

test("resumenPedido: envío y total (gratis desde un monto, retiro sin envío)", () => {
  const cfg = publica(porBarrio());
  const zona = zonaDeEnvio(porBarrio().envio, { barrio: "bcentro1" }).zona;
  assert.equal(resumenPedido(cfg, { modo: "envio", subtotal: 10000, zona }).envio, 1500);
  assert.equal(resumenPedido(cfg, { modo: "envio", subtotal: 10000, zona }).total, 11500);
  assert.equal(resumenPedido(cfg, { modo: "envio", subtotal: 30000, zona }).envio, 0); // gratis por la compra
  assert.equal(resumenPedido(cfg, { modo: "envio", subtotal: 10000, zona: null }).total, 10000); // todavía sin barrio
  assert.equal(resumenPedido(cfg, { modo: "retiro", subtotal: 10000, zona }).total, 10000); // retiro: nunca hay envío
});

test("resumenPedido: formas de pago ofrecidas, elegida y cuánto se paga ahora", () => {
  const sin = publica(cfgOf());
  let r = resumenPedido(sin, { modo: "retiro", subtotal: 10000 });
  assert.deepEqual(r.metodos, ["transferencia", "efectivo"]);
  assert.equal(r.metodo, null); // hay dos: tiene que elegir
  assert.equal(r.ahora, 0);
  r = resumenPedido(sin, { modo: "retiro", subtotal: 10000, metodo: "transferencia" });
  assert.equal(r.metodo, "transferencia");
  assert.equal(r.ahora, 10000);
  assert.equal(r.alRecibir, 0);
  r = resumenPedido(sin, { modo: "retiro", subtotal: 10000, metodo: "efectivo" });
  assert.equal(r.ahora, 0);
  assert.equal(r.alRecibir, 10000);
  assert.equal(resumenPedido(sin, { modo: "retiro", subtotal: 10000, metodo: "mercadopago" }).metodo, null); // no se ofrece: hay que elegir de nuevo
  assert.equal(r.sePuedePagar, true);
});

test("resumenPedido: con seña obligatoria no se ofrece efectivo y se pide solo el porcentaje", () => {
  const cfg = publica(cfgOf({ pago: { ...CONFIG.pago, sena: senaEn(50, { desde: 20000 }) } }));
  const chico = resumenPedido(cfg, { modo: "retiro", subtotal: 10000, metodo: "efectivo" });
  assert.deepEqual(chico.metodos, ["transferencia", "efectivo"]); // por debajo del monto no hay seña
  const grande = resumenPedido(cfg, { modo: "retiro", subtotal: 40000, metodo: "efectivo" });
  assert.deepEqual(grande.metodos, ["transferencia"]);
  assert.equal(grande.metodo, "transferencia"); // queda una sola: ya está elegida
  assert.equal(grande.ahora, 20000);
  assert.equal(grande.alRecibir, 20000);
  assert.equal(grande.adelanto.transferencia, 20000);
});

test("resumenPedido: compra mínima y sin ninguna forma de pago", () => {
  const cfg = publica(cfgOf({ minimo: 8000 }));
  assert.equal(resumenPedido(cfg, { modo: "retiro", subtotal: 5000 }).minimoFalta, 3000);
  assert.equal(resumenPedido(cfg, { modo: "retiro", subtotal: 8000 }).minimoFalta, 0);
  // Por ejemplo, Mercado Pago era la única forma de pago y se desconectó: la tienda no ofrece ninguna
  const nadie = { ...publica(cfgOf()), metodos: [] };
  const r = resumenPedido(nadie, { modo: "retiro", subtotal: 5000 });
  assert.equal(r.sePuedePagar, false);
  assert.equal(r.metodo, null);
});

test("lo que muestra la tienda coincide con lo que cobra el servidor", async () => {
  const { validateOrder, normalizeProducts } = await import("../public/shared/rules.mjs");
  const cfg = porBarrio();
  const publicaBarrios = publica(cfg);
  const items = [{ pid: "pmedia01", qty: 2 }]; // 12.000
  const zona = zonaDeEnvio(cfg.envio, { barrio: "bnorte01" }).zona;
  const tienda = resumenPedido(publicaBarrios, { modo: "envio", subtotal: 12000, zona, metodo: "transferencia" });
  const { value, error } = validateOrder(
    { modo: "envio", date: "2026-03-04", franja: "manana01", direccion: "Mitre 456, Bariloche", barrio: "bnorte01", name: "Ana Pérez", phone: "2944 12-3456", metodo: "transferencia", items },
    cfg, normalizeProducts(PRODUCTS), { now: NOW },
  );
  assert.equal(error, undefined);
  assert.equal(value.total, tienda.total);
  assert.equal(value.envio, tienda.envio);
});
