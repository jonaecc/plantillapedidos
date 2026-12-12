// El mapa del proyecto (docs/MAPA-DEL-PROYECTO.md) tiene que estar al día y no nombrar archivos que ya no existen.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIN, INICIO, mapaActualizado } from "../docs/generar-mapa.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("la lista de funciones del mapa está al día con el código", () => {
  const { actual, nuevo } = mapaActualizado();
  assert.equal(actual, nuevo, "Cambiaste o agregaste funciones: corré `node docs/generar-mapa.mjs` para actualizar docs/MAPA-DEL-PROYECTO.md");
});

test("la parte escrita a mano del mapa solo nombra archivos que existen", () => {
  const { actual } = mapaActualizado();
  const manual = actual.slice(0, actual.indexOf(INICIO)) + actual.slice(actual.indexOf(FIN));
  const rutas = [...manual.matchAll(/`((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.(?:mjs|js|css|html|md))`/g)].map((m) => m[1]);
  assert.ok(rutas.length > 10, "el mapa debería nombrar varios archivos");
  const faltan = [...new Set(rutas)].filter((r) => !fs.existsSync(path.join(RAIZ, r)));
  assert.deepEqual(faltan, [], "El mapa nombra archivos que no existen: " + faltan.join(", "));
});

test("las funciones que nombra la parte escrita a mano existen en el código", () => {
  const { actual } = mapaActualizado();
  const manual = actual.slice(0, actual.indexOf(INICIO)) + actual.slice(actual.indexOf(FIN));
  const nombres = [...new Set([...manual.matchAll(/`([a-z]+[A-Z][A-Za-z]*|[A-Z][A-Z_]{3,})(?:\(.*?\))?`/g)].map((m) => m[1]))];
  const codigo = [];
  const leer = (dir) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) leer(p); else if (/\.(mjs|js)$/.test(f.name)) codigo.push(fs.readFileSync(p, "utf8")); } };
  leer(path.join(RAIZ, "netlify")); leer(path.join(RAIZ, "public"));
  const todo = codigo.join("\n");
  const faltan = nombres.filter((n) => !new RegExp("\\b" + n + "\\b").test(todo));
  assert.deepEqual(faltan, [], "El mapa nombra funciones o constantes que ya no existen: " + faltan.join(", "));
});
