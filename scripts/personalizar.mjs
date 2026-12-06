// Arma la carpeta "dist" (lo que se publica) a partir de "public" y de public/shared/negocio.mjs:
// pone el nombre, la descripción, el logo y los colores del negocio en las páginas.
// Netlify lo ejecuta solo en cada deploy (ver netlify.toml). Para probarlo en tu compu: npm run personalizar
import { cpSync, rmSync, readdirSync, readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---------- Colores: de un solo color principal salen todos los de la paleta (claro y oscuro) ----------
function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) throw new Error(`El color "${hex}" no es válido. Usá el formato #RRGGBB, por ejemplo #2f6fed.`);
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  const d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: s * 100, l: l * 100 };
}
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return "#" + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contraste = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

export function paleta(color) {
  const { h, s } = hexToHsl(color);
  const sat = Math.max(35, Math.min(s, 90));
  // Claro: el color de botones se oscurece lo justo para que el texto blanco se lea bien
  let l = hexToHsl(color).l;
  let acL = hslToHex(h, sat, l);
  while (contraste(acL, "#ffffff") < 4.5 && l > 8) { l -= 2; acL = hslToHex(h, sat, l); }
  const claro = {
    bg: hslToHex(h, Math.min(sat, 75), 96), card: "#ffffff", tx: hslToHex(h, 45, 14), mu: hslToHex(h, 18, 38),
    ac: acL, ac2: hslToHex(h, Math.min(sat, 85), 91), bd: hslToHex(h, 35, 85), off: hslToHex(h, 30, 91), er: "#c62828",
  };
  // Oscuro: el color se aclara hasta que se lea sobre el fondo oscuro
  const bgD = hslToHex(h, Math.min(sat, 45), 10);
  let lo = Math.max(hexToHsl(color).l, 45);
  let acD = hslToHex(h, sat, lo);
  while (contraste(acD, bgD) < 4.5 && lo < 85) { lo += 3; acD = hslToHex(h, sat, lo); }
  const oscuro = {
    bg: bgD, card: hslToHex(h, Math.min(sat, 40), 15), tx: hslToHex(h, 70, 95), mu: hslToHex(h, 28, 72),
    ac: acD, ac2: hslToHex(h, Math.min(sat, 40), 25), bd: hslToHex(h, 30, 26), off: hslToHex(h, 35, 19), er: "#ff8a80",
  };
  return { claro, oscuro };
}

export function tokensCss(color) {
  const { claro: c, oscuro: o } = paleta(color);
  const v = (p) => `--bg:${p.bg};--card:${p.card};--tx:${p.tx};--mu:${p.mu};--ac:${p.ac};--ac2:${p.ac2};--bd:${p.bd};--off:${p.off};--er:${p.er};`;
  return `/* Generado por scripts/personalizar.mjs a partir del color de public/shared/negocio.mjs. No lo edites a mano. */
:root{${v(c)}color-scheme:light dark;
  --ok:#1f8a3c;--warn-bg:#fff1c9;--warn-tx:#6b4a00}
@media (prefers-color-scheme:dark){:root{${v(o)}
  --ok:#6fd49a;--warn-bg:#3d3212;--warn-tx:#ffd77a}}
`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function estampar(html, negocio) {
  const { claro, oscuro } = paleta(negocio.color);
  return html
    .replaceAll("{{NOMBRE}}", esc(negocio.nombre))
    .replaceAll("{{DESCRIPCION}}", esc(negocio.descripcion))
    .replaceAll("{{LOGO}}", esc(negocio.logo))
    .replaceAll("{{COLOR_CLARO}}", claro.bg)
    .replaceAll("{{COLOR_OSCURO}}", oscuro.bg);
}

function* archivos(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* archivos(p);
    else yield p;
  }
}

export async function construir({ origen, destino }) {
  const { NEGOCIO } = await import(pathToFileURL(join(origen, "shared", "negocio.mjs")).href);
  if (!NEGOCIO.nombre || String(NEGOCIO.nombre).trim().length < 2) throw new Error("Falta el nombre del negocio en public/shared/negocio.mjs");
  if (!existsSync(join(origen, NEGOCIO.logo))) throw new Error(`No encuentro el logo "${NEGOCIO.logo}" dentro de la carpeta public. Subilo ahí o corregí el nombre en negocio.mjs.`);
  rmSync(destino, { recursive: true, force: true });
  cpSync(origen, destino, { recursive: true });
  for (const f of archivos(destino)) {
    if (f.endsWith(".html")) writeFileSync(f, estampar(readFileSync(f, "utf8"), NEGOCIO));
  }
  writeFileSync(join(destino, "css", "tokens.css"), tokensCss(NEGOCIO.color));
  // El logo de ejemplo toma el color del negocio (un logo propio se deja tal cual)
  if (NEGOCIO.logo === "logo.svg") {
    const f = join(destino, "logo.svg");
    writeFileSync(f, readFileSync(f, "utf8").replaceAll("#2f6fed", paleta(NEGOCIO.color).claro.ac));
  }
  return NEGOCIO;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    const n = await construir({ origen: join(raiz, "public"), destino: join(raiz, "dist") });
    console.log(`Listo: "${n.nombre}" (color ${n.color}) → carpeta dist`);
  } catch (e) {
    console.error("\nNo se pudo personalizar el negocio:\n  " + e.message + "\n");
    process.exit(1);
  }
}
