// core/ tiene que poder copiarse a otra plantilla sin llevarse nada más: no importa nada propio de cada negocio.
// Única excepción: ../app.mjs (el nombre de la plantilla), que está fuera de core/ a propósito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RAIZ = new URL("../../", import.meta.url).pathname;
const importsDe = (ruta) => [...readFileSync(ruta, "utf8").matchAll(/(?:^|\n)\s*(?:import|export)\b[^"'\n;]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g)].map((m) => m[1] || m[2]);
const archivos = (dir, ext) => readdirSync(join(RAIZ, dir)).filter((f) => f.endsWith(ext)).map((f) => join(RAIZ, dir, f));

test("los archivos de core/ solo importan de core/ (o de node:, o de ../app.mjs)", () => {
  for (const f of archivos("core", ".mjs")) {
    for (const spec of importsDe(f)) {
      const ok = spec.startsWith("node:") || spec === "../app.mjs" || /^\.\/[\w-]+\.mjs$/.test(spec);
      assert.ok(ok, `${f.replace(RAIZ, "")} importa "${spec}", que no es de core/`);
    }
  }
});

test("los archivos del navegador de public/core/ solo importan de public/core/", () => {
  for (const f of archivos("public/core", ".js")) {
    for (const spec of importsDe(f)) assert.ok(/^\.\/[\w-]+\.js$/.test(spec), `${f.replace(RAIZ, "")} importa "${spec}", que no es de public/core/`);
  }
});

test("el detector funciona: reconoce los imports que hay", () => {
  assert.ok(importsDe(join(RAIZ, "core/mp-oauth.mjs")).includes("../app.mjs"));
  assert.ok(importsDe(join(RAIZ, "core/mp-oauth.mjs")).includes("./mp-client.mjs"));
});
