// Ubicar una dirección en el mapa con OpenStreetMap (Nominatim). Gratis y sin clave.
// Reglas de uso de Nominatim: identificarse con User-Agent, poco volumen y sin repetir consultas
// (por eso se guarda cada respuesta). Las consultas las hace SIEMPRE el servidor, nunca el navegador.
import { createHash } from "node:crypto";

const URL_BUSCAR = "https://nominatim.openstreetmap.org/search";
const URL_INVERSA = "https://nominatim.openstreetmap.org/reverse";
const GUARDAR_DIAS = 60;

const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Palabras que no ayudan a reconocer una calle (tipos de vía y abreviaturas)
const SIN_VALOR = new Set(["calle", "avenida", "pasaje", "bulevar", "boulevard", "diagonal", "general", "doctor", "coronel", "ingeniero", "presidente", "comodoro", "almirante", "brigadier", "capitan", "teniente", "sargento", "cabo", "padre", "monsenor"]);

// Número de puerta que escribió el cliente (el primero de 1 a 5 cifras) y las palabras de la calle que lo anteceden
export function partesDireccion(query) {
  const q = sinTildes(query);
  const m = q.match(/(^|[^\d])(\d{1,5})(?!\d)/);
  const numero = m ? m[2] : null;
  const calle = (numero ? q.slice(0, m.index + m[1].length) : q.split(",")[0]).split(",")[0];
  const palabras = calle.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 5 && !SIN_VALOR.has(w));
  return { numero, palabras };
}

// ¿El resultado encontrado es de verdad esa calle y ese número? Si no, la ubicación es aproximada.
export function esAproximada(query, row) {
  const { numero, palabras } = partesDireccion(query);
  const a = row?.address || {};
  const num = a.house_number ? sinTildes(a.house_number) : null;
  if (!numero || !num || !new RegExp("(^|[^\\d])" + numero + "(?!\\d)").test(num)) return true;
  const calle = sinTildes(a.road || a.pedestrian || a.footway || "");
  return palabras.some((w) => !calle.includes(w));
}

// Devuelve { lat, lng, label, aprox } o null si no la encuentra. Si el servicio no responde, lanza error.
// aprox = true cuando no se encontró el número exacto o el nombre de la calle no coincide del todo.
// bias: { lat, lng } del local; hace que gane la localidad cercana cuando falta la ciudad en la dirección.
export async function buscarDireccion(query, { bias = null, fetchFn = fetch, siteUrl = "" } = {}) {
  const u = new URL(URL_BUSCAR);
  u.searchParams.set("q", query);
  u.searchParams.set("format", "jsonv2");
  u.searchParams.set("limit", "5");
  u.searchParams.set("addressdetails", "1");
  u.searchParams.set("countrycodes", "ar");
  u.searchParams.set("accept-language", "es");
  if (bias) {
    const d = 0.5; // ~55 km a la redonda: solo prioriza, no excluye
    u.searchParams.set("viewbox", `${bias.lng - d},${bias.lat + d},${bias.lng + d},${bias.lat - d}`);
    u.searchParams.set("bounded", "0");
  }
  const res = await fetchFn(u, {
    headers: { "user-agent": `tienda-pedidos/1.0 (${siteUrl || "https://netlify.app"})`, "accept-language": "es" },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error("El servicio de mapas respondió " + res.status);
  const rows = await res.json();
  const buenas = (Array.isArray(rows) ? rows : []).filter((x) => Number.isFinite(Number(x?.lat)) && Number.isFinite(Number(x?.lon)));
  if (!buenas.length) return null;
  // De los resultados, gana el que tiene el número y la calle correctos; si ninguno, el primero (marcado como aproximado)
  const r = buenas.find((x) => !esAproximada(query, x)) || buenas[0];
  return { lat: Number(r.lat), lng: Number(r.lon), label: String(r.display_name || query).slice(0, 160), aprox: esAproximada(query, r) };
}

// ---------- Ubicación por GPS ----------
// Rango de Argentina continental e islas, con margen: rechaza coordenadas inventadas o fuera de lugar
export const coordValida = (lat, lng) => typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
  && lat >= -56 && lat <= -21 && lng >= -74 && lng <= -53;
export const redondear = (n) => Math.round(n * 1e5) / 1e5;

// Dirección de unas coordenadas (para mostrarla). Si el servicio no responde, se devuelve un texto simple: el GPS igual sirve.
export async function direccionDeCoordenadas(stores, lat, lng, { fetchFn = fetch, siteUrl = "" } = {}) {
  const txt = `Ubicación marcada (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  const key = "rev_" + createHash("sha256").update(lat.toFixed(4) + "," + lng.toFixed(4)).digest("hex").slice(0, 40);
  try {
    const hit = await stores.limites.get(key, { type: "json" });
    if (hit?.label && Date.now() - hit.at < GUARDAR_DIAS * 86400000) return hit.label;
    const u = new URL(URL_INVERSA);
    u.searchParams.set("lat", String(lat));
    u.searchParams.set("lon", String(lng));
    u.searchParams.set("format", "jsonv2");
    u.searchParams.set("zoom", "18");
    u.searchParams.set("accept-language", "es");
    const res = await fetchFn(u, { headers: { "user-agent": `tienda-pedidos/1.0 (${siteUrl || "https://netlify.app"})`, "accept-language": "es" }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return txt;
    const j = await res.json();
    const label = String(j?.display_name || "").slice(0, 160);
    if (!label) return txt;
    await stores.limites.setJSON(key, { label, at: Date.now() });
    return label;
  } catch { return txt; }
}

// Igual que buscarDireccion pero recuerda las respuestas (la misma dirección no se vuelve a consultar)
export async function buscarDireccionGuardada(stores, query, opts = {}) {
  const norm = String(query).trim().replace(/\s+/g, " ").toLowerCase();
  const b = opts.bias ? `${opts.bias.lat.toFixed(2)},${opts.bias.lng.toFixed(2)}` : "";
  const key = "geo_" + createHash("sha256").update(norm + "|" + b).digest("hex").slice(0, 40);
  const hit = await stores.limites.get(key, { type: "json" });
  if (hit?.lat != null && Date.now() - hit.at < GUARDAR_DIAS * 86400000) return { lat: hit.lat, lng: hit.lng, label: hit.label, aprox: hit.aprox === true };
  const r = await buscarDireccion(query, opts);
  if (r) await stores.limites.setJSON(key, { ...r, at: Date.now() });
  return r;
}
