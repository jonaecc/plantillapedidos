import { test } from "node:test";
import assert from "node:assert/strict";
import { buscarDireccion, coordValida, direccionDeCoordenadas, esAproximada } from "../netlify/lib/geo.mjs";
import { fakeStores } from "./helpers.mjs";

const fila = (lat, lon, road, house_number, display_name) => ({ lat: String(lat), lon: String(lon), display_name, address: { road, ...(house_number ? { house_number } : {}) } });
const fetchCon = (rows, ok = true) => async () => ({ ok, status: ok ? 200 : 503, json: async () => rows });

test("mapa: «Nueva Granada 222» no se confunde con una calle que se llama solo «Granada»", async () => {
  const soloCalle = fila(-34.6, -58.4, "Granada", null, "Granada, Buenos Aires");
  const r = await buscarDireccion("Nueva Granada 222", { fetchFn: fetchCon([soloCalle]) });
  assert.equal(r.aprox, true, "sin número y con otro nombre de calle: se avisa que es aproximada");
  assert.equal(r.label, "Granada, Buenos Aires");
});

test("mapa: de varios resultados gana el que tiene el número y la calle correctos", async () => {
  const rows = [
    fila(-34.6, -58.4, "Granada", null, "Granada, Buenos Aires"),
    fila(-34.7, -58.5, "Nueva Granada", "222", "222, Nueva Granada, Buenos Aires"),
  ];
  const r = await buscarDireccion("Nueva Granada 222, Buenos Aires", { fetchFn: fetchCon(rows) });
  assert.deepEqual([r.lat, r.lng, r.aprox], [-34.7, -58.5, false]);
});

test("mapa: el número tiene que ser el mismo (222 no es 2220) y las abreviaturas no molestan", () => {
  assert.equal(esAproximada("Mitre 100, Bariloche", fila(0, 0, "Mitre", "1100")), true);
  assert.equal(esAproximada("Mitre 100, Bariloche", fila(0, 0, "Mitre", "100")), false);
  assert.equal(esAproximada("Av Corrientes 1234", fila(0, 0, "Avenida Corrientes", "1234")), false);
  assert.equal(esAproximada("Gral. Paz 500", fila(0, 0, "General Paz", "500")), false);
  assert.equal(esAproximada("Mitre, Bariloche", fila(0, 0, "Mitre", "100")), true, "sin número escrito, siempre aproximada");
});

test("mapa: sin resultados devuelve null; si el servicio falla, avisa con error", async () => {
  assert.equal(await buscarDireccion("Nada 123", { fetchFn: fetchCon([]) }), null);
  await assert.rejects(buscarDireccion("Nada 123", { fetchFn: fetchCon([], false) }));
});

test("GPS: solo se aceptan coordenadas de Argentina y que sean números", () => {
  assert.equal(coordValida(-41.1335, -71.3103), true);
  assert.equal(coordValida(-34.6, -58.4), true);
  assert.equal(coordValida(51.5, -0.12), false, "Londres");
  assert.equal(coordValida(0, 0), false);
  assert.equal(coordValida(NaN, -58), false);
  assert.equal(coordValida("-34.6", "-58.4"), false);
  assert.equal(coordValida(Infinity, -58), false);
});

test("GPS: la dirección de unas coordenadas se guarda; si el servicio no responde se usa un texto simple", async () => {
  const stores = fakeStores();
  let llamadas = 0;
  const fetchFn = async () => { llamadas++; return { ok: true, json: async () => ({ display_name: "Mitre 100, Bariloche" }) }; };
  assert.equal(await direccionDeCoordenadas(stores, -41.1335, -71.3103, { fetchFn }), "Mitre 100, Bariloche");
  assert.equal(await direccionDeCoordenadas(stores, -41.1335, -71.3103, { fetchFn }), "Mitre 100, Bariloche");
  assert.equal(llamadas, 1, "la segunda vez sale de lo guardado");
  const caido = await direccionDeCoordenadas(fakeStores(), -34.6, -58.4, { fetchFn: async () => { throw new Error("sin red"); } });
  assert.match(caido, /^Ubicación marcada \(-34\.6000, -58\.4000\)$/);
  const mal = await direccionDeCoordenadas(fakeStores(), -34.6, -58.4, { fetchFn: async () => ({ ok: false, status: 503 }) });
  assert.match(mal, /^Ubicación marcada/);
});
