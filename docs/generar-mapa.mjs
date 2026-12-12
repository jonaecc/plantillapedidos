// Arma la parte automática de docs/MAPA-DEL-PROYECTO.md: qué hace cada archivo, qué funciones exporta,
// qué rutas atiende el servidor y qué datos guarda. Lo lee de los comentarios del propio código.
//   node docs/generar-mapa.mjs           reescribe el mapa
//   node docs/generar-mapa.mjs --check   solo avisa si quedó desactualizado (lo usa npm test)
// Para que una función salga bien explicada, dejale un comentario `//` justo arriba.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MAPA = path.join(RAIZ, "docs", "MAPA-DEL-PROYECTO.md");
export const INICIO = "<!-- AUTO:INICIO (no editar a mano: lo arma docs/generar-mapa.mjs) -->";
export const FIN = "<!-- AUTO:FIN -->";

const GRUPOS = [
  ["Servidor: la lógica del negocio", "netlify/lib"],
  ["Reglas que comparten la web y el servidor", "public/shared"],
  ["Web del cliente", "public/js"],
  ["Panel: base", "public/admin/js"],
  ["Panel: pantallas", "public/admin/js/views"],
];

const listar = (dir) => {
  const abs = path.join(RAIZ, dir);
  return fs.existsSync(abs) ? fs.readdirSync(abs).filter((f) => /\.(mjs|js)$/.test(f)).sort() : [];
};
const comentarioArriba = (lineas, i) => {
  const out = [];
  for (let j = i - 1; j >= 0 && /^\s*\/\//.test(lineas[j]); j--) {
    const t = lineas[j].replace(/^\s*\/\/\s?/, "").trim();
    if (t && !/^[-=─]{3,}.*[-=─]{3,}$/.test(t)) out.unshift(t); // los renglones de "---------- Título ----------" no explican nada
  }
  return out.join(" ").replace(/\s+/g, " ").slice(0, 260);
};
const encabezado = (lineas) => {
  const out = [];
  for (const l of lineas) {
    if (/^\s*\/\//.test(l)) { const t = l.replace(/^\s*\/\/\s?/, "").trim(); if (t && !/^[=\-─]{3,}/.test(t)) out.push(t); }
    else if (l.trim() === "" && !out.length) continue;
    else break;
  }
  return out.join(" ").replace(/\s+/g, " ").slice(0, 320);
};

// Texto entre paréntesis hasta el que cierra (si la firma sigue en otra línea, se corta con …)
function parametros(resto) {
  let n = 1, i = 0;
  for (; i < resto.length && n > 0; i++) { if (resto[i] === "(") n++; else if (resto[i] === ")") n--; }
  return n === 0 ? resto.slice(0, i - 1).trim().replace(/\s+/g, " ") : resto.trim().replace(/\s+/g, " ") + "…";
}

export function leerModulo(rel) {
  const lineas = fs.readFileSync(path.join(RAIZ, rel), "utf8").split("\n");
  const funciones = [], otros = [];
  lineas.forEach((l, i) => {
    let m = l.match(/^export\s+(?:async\s+)?function\*?\s+([A-Za-z0-9_$]+)\s*\(/);
    if (m) return funciones.push({ nombre: m[1], firma: `${m[1]}(${parametros(l.slice(l.indexOf("(") + 1))})`, nota: comentarioArriba(lineas, i) });
    m = l.match(/^export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/);
    if (m && /\)\s*=>/.test(l)) return funciones.push({ nombre: m[1], firma: `${m[1]}(${parametros(l.slice(l.indexOf("(") + 1))})`, nota: comentarioArriba(lineas, i) });
    m = l.match(/^export\s+(?:const|let|class)\s+([A-Za-z0-9_$]+)/);
    if (m) return otros.push({ nombre: m[1], nota: comentarioArriba(lineas, i) });
    m = l.match(/^export\s*\{([^}]*)\}/);
    if (m) m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean).forEach((n) => otros.push({ nombre: n, nota: "" }));
  });
  return { encabezado: encabezado(lineas), funciones, otros };
}

function rutas() {
  const out = [];
  for (const f of listar("netlify/functions")) {
    const src = fs.readFileSync(path.join(RAIZ, "netlify/functions", f), "utf8");
    const p = src.match(/path:\s*"([^"]+)"/)?.[1];
    const s = src.match(/schedule:\s*"([^"]+)"/)?.[1];
    out.push(`- \`netlify/functions/${f}\` — ${p ? `atiende \`${p}\`` : s ? `se ejecuta sola (programada: \`${s}\`)` : "función del servidor"}.`);
  }
  return out;
}
function almacenes() {
  const f = path.join(RAIZ, "netlify/lib/stores.mjs");
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").map((l) => l.match(/^\s*([A-Za-z0-9_]+):\s*getStore\(\{\s*name:\s*"([^"]+)".*?\/\/\s*(.*)$/)).filter(Boolean).map((m) => `- \`${m[2]}\` — ${m[3]}`);
}

export function construir() {
  const out = [];
  out.push("### Puertas de entrada del servidor", "", ...rutas(), "");
  const alm = almacenes();
  if (alm.length) out.push("### Datos que guarda la app (Netlify Blobs)", "", ...alm, "");
  for (const [titulo, dir] of GRUPOS) {
    const archivos = listar(dir);
    if (!archivos.length) continue;
    out.push(`### ${titulo}`, "");
    for (const f of archivos) {
      const rel = `${dir}/${f}`;
      const m = leerModulo(rel);
      out.push(`#### \`${rel}\``, "");
      if (m.encabezado) out.push(m.encabezado, "");
      for (const fn of m.funciones) out.push(`- \`${fn.firma}\`${fn.nota ? " — " + fn.nota : ""}`);
      const conNota = m.otros.filter((o) => o.nota), sinNota = m.otros.filter((o) => !o.nota);
      for (const o of conNota) out.push(`- \`${o.nombre}\` — ${o.nota}`);
      if (sinNota.length) out.push(`- También exporta: ${sinNota.map((o) => "`" + o.nombre + "`").join(", ")}.`);
      out.push("");
    }
  }
  return out.join("\n").trimEnd();
}

// Devuelve el texto completo del mapa con la parte automática al día
export function mapaActualizado() {
  const actual = fs.readFileSync(MAPA, "utf8");
  const a = actual.indexOf(INICIO), b = actual.indexOf(FIN);
  if (a < 0 || b < a) throw new Error("Al mapa le faltan las marcas AUTO:INICIO / AUTO:FIN.");
  return { actual, nuevo: actual.slice(0, a + INICIO.length) + "\n\n" + construir() + "\n\n" + actual.slice(b) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { actual, nuevo } = mapaActualizado();
  if (process.argv.includes("--check")) {
    if (actual !== nuevo) { console.error("El mapa del proyecto está desactualizado. Corré: node docs/generar-mapa.mjs"); process.exit(1); }
    console.log("El mapa del proyecto está al día.");
  } else {
    fs.writeFileSync(MAPA, nuevo);
    console.log("Mapa del proyecto actualizado: docs/MAPA-DEL-PROYECTO.md");
  }
}
