import { test } from "node:test";
import assert from "node:assert/strict";
import { medirUbicacion, mensajeUbicacion, metros } from "../public/shared/ubicacion.mjs";

// GPS de mentira: guarda los avisos y deja disparar lecturas a mano. Reloj y temporizador también son de mentira.
function mundo() {
  const w = { t: 1_000_000, timers: [], cleared: 0, ok: null, ko: null, opts: null, ahora: () => w.t };
  w.geo = {
    watchPosition(ok, ko, opts) { w.ok = ok; w.ko = ko; w.opts = opts; return 7; },
    clearWatch(id) { assert.equal(id, 7); w.cleared++; },
  };
  w.setTimer = (fn, ms) => { w.timers.push({ fn, ms }); return w.timers.length; };
  w.clearTimer = () => {};
  w.lectura = (accuracy, extra = {}) => w.ok({ coords: { latitude: -41.14, longitude: -71.31, accuracy, ...extra.coords }, timestamp: extra.timestamp ?? w.t });
  w.vencer = () => w.timers.at(-1).fn();
  w.medir = (o = {}) => medirUbicacion({ geo: w.geo, ahora: w.ahora, setTimer: w.setTimer, clearTimer: w.clearTimer, ...o });
  return w;
}

test("ubicación: pide alta precisión sin usar lecturas guardadas", () => {
  const w = mundo(); w.medir().catch(() => {});
  assert.deepEqual([w.opts.enableHighAccuracy, w.opts.maximumAge], [true, 0]);
});

test("ubicación: una lectura precisa se usa enseguida", async () => {
  const w = mundo(); const p = w.medir();
  w.lectura(12);
  assert.deepEqual(await p, { lat: -41.14, lng: -71.31, precision: 12 });
  assert.equal(w.cleared, 1, "deja de escuchar al GPS");
});

test("ubicación: la primera lectura aproximada NO se usa; se espera y se queda con la mejor", async () => {
  const w = mundo(); const avances = []; const p = w.medir({ onProgreso: (m) => avances.push(m) });
  w.lectura(4000); // antenas/wifi con el GPS apagado
  w.lectura(900);
  w.lectura(35, { coords: { latitude: -41.1401 } }); // el GPS enganchó
  const r = await p;
  assert.equal(r.precision, 35);
  assert.equal(r.lat, -41.1401);
  assert.deepEqual(avances, [4000, 900, 35]);
});

test("ubicación: si pasa el tiempo y solo hay una lectura imprecisa, se rechaza (GPS apagado)", async () => {
  const w = mundo(); const p = w.medir();
  w.lectura(3500);
  w.vencer();
  await assert.rejects(p, (e) => e.code === "imprecisa" && e.precision === 3500);
  assert.equal(w.cleared, 1);
});

test("ubicación: si pasa el tiempo con una lectura aceptable (no ideal), se usa", async () => {
  const w = mundo(); const p = w.medir();
  w.lectura(120);
  w.vencer();
  assert.equal((await p).precision, 120);
});

test("ubicación: lecturas viejas guardadas por el celular se ignoran", async () => {
  const w = mundo(); const p = w.medir();
  w.lectura(5, { timestamp: w.t - 10 * 60000 }); // de hace 10 minutos
  w.vencer();
  await assert.rejects(p, (e) => e.code === "no_disponible");
});

test("ubicación: sin dato de precisión no se confía", async () => {
  const w = mundo(); const p = w.medir();
  w.ok({ coords: { latitude: -41.14, longitude: -71.31, accuracy: null }, timestamp: w.t });
  w.vencer();
  await assert.rejects(p, (e) => e.code === "imprecisa");
});

test("ubicación: coordenadas inválidas se ignoran", async () => {
  const w = mundo(); const p = w.medir();
  w.ok({ coords: { latitude: NaN, longitude: -71.31, accuracy: 5 }, timestamp: w.t });
  w.vencer();
  await assert.rejects(p, (e) => e.code === "no_disponible");
});

test("ubicación: permiso denegado corta enseguida; error común espera al tiempo", async () => {
  let w = mundo(); let p = w.medir();
  w.ko({ code: 1 });
  await assert.rejects(p, (e) => e.code === "permiso");
  w = mundo(); p = w.medir();
  w.ko({ code: 2 }); // posición no disponible: puede mejorar solo
  w.lectura(20);
  assert.equal((await p).precision, 20);
  w = mundo(); p = w.medir();
  w.ko({ code: 2 });
  w.vencer();
  await assert.rejects(p, (e) => e.code === "no_disponible");
});

test("ubicación: sin soporte del navegador y topes propios (el local pide más precisión)", async () => {
  await assert.rejects(medirUbicacion({ geo: null }), (e) => e.code === "sin_soporte");
  const w = mundo(); const p = w.medir({ buena: 20, maxima: 60 });
  w.lectura(80);
  w.vencer();
  await assert.rejects(p, (e) => e.code === "imprecisa");
});

test("ubicación: mensajes claros para cada caso", () => {
  assert.match(mensajeUbicacion({ code: "permiso" }), /permiso/);
  assert.match(mensajeUbicacion({ code: "imprecisa", precision: 2300 }), /2,3 km.*Prendé el GPS/);
  assert.match(mensajeUbicacion({ code: "no_disponible" }), /GPS esté prendido/);
  assert.match(mensajeUbicacion({ code: "sin_soporte" }, { escribir: "Escribí la dirección." }), /navegador.*Escribí la dirección/);
  assert.equal(metros(48), "50 m");
  assert.equal(metros(137), "140 m");
});
