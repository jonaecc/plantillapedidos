import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { construir, paleta } from "../scripts/personalizar.mjs";

const ORIGEN = new URL("../public", import.meta.url).pathname;
const html = (dir, rel) => readFileSync(join(dir, rel), "utf8");

test("la plantilla se personaliza sin dejar marcadores sueltos", async () => {
  const destino = mkdtempSync(join(tmpdir(), "dist-"));
  const n = await construir({ origen: ORIGEN, destino });
  for (const rel of ["index.html", "admin/index.html", "admin/login.html"]) {
    const t = html(destino, rel);
    assert.ok(!t.includes("{{"), rel + " tiene marcadores sin reemplazar");
    assert.ok(t.includes(n.nombre), rel + " no muestra el nombre del negocio");
  }
  assert.match(html(destino, "css/tokens.css"), /--ac:#[0-9a-f]{6}/);
});

test("la plantilla no trae datos de ningún negocio real", () => {
  const prohibidas = [/toxi/i, /549\d{9,10}/];
  const ok = new Set(["5491100000000", "5491155551234"]);
  const mirar = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { mirar(p); continue; }
      if (!/\.(mjs|js|html|css|svg|md|toml)$/.test(f)) continue;
      const t = readFileSync(p, "utf8");
      for (const re of prohibidas) {
        for (const m of t.match(new RegExp(re.source, "gi")) || []) assert.ok(ok.has(m), `${p} contiene "${m}"`);
      }
    }
  };
  mirar(ORIGEN);
});

test("los botones se leen bien con cualquier color elegido", () => {
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const color of ["#2f6fed", "#d6336c", "#2f9e44", "#7048e8", "#e8590c", "#212529", "#ffd43b", "#ffffff"]) {
    const { claro, oscuro } = paleta(color);
    assert.ok(cr(claro.ac, "#ffffff") >= 4.5, `${color}: botón claro con poco contraste`);
    assert.ok(cr(oscuro.ac, oscuro.bg) >= 4.5, `${color}: color oscuro con poco contraste`);
  }
});

test("un color inválido da un mensaje claro", () => {
  assert.throws(() => paleta("azul"), /formato #RRGGBB/);
});
