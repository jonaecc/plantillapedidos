// Ubicar una dirección en el mapa con OpenStreetMap (Nominatim). Gratis y sin clave.
// Reglas de uso de Nominatim: identificarse con User-Agent, poco volumen y sin repetir consultas
// (por eso se guarda cada respuesta). Las consultas las hace SIEMPRE el servidor, nunca el navegador.
import { createHash } from "node:crypto";

const URL_BUSCAR = "https://nominatim.openstreetmap.org/search";
const GUARDAR_DIAS = 60;

// Devuelve { lat, lng, label } o null si no la encuentra. Si el servicio no responde, lanza error.
// bias: { lat, lng } del local; hace que gane la localidad cercana cuando falta la ciudad en la dirección.
export async function buscarDireccion(query, { bias = null, fetchFn = fetch, siteUrl = "" } = {}) {
  const u = new URL(URL_BUSCAR);
  u.searchParams.set("q", query);
  u.searchParams.set("format", "jsonv2");
  u.searchParams.set("limit", "1");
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
  const r = Array.isArray(rows) ? rows[0] : null;
  const lat = Number(r?.lat), lng = Number(r?.lon);
  if (!r || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, label: String(r.display_name || query).slice(0, 160) };
}

// Igual que buscarDireccion pero recuerda las respuestas (la misma dirección no se vuelve a consultar)
export async function buscarDireccionGuardada(stores, query, opts = {}) {
  const norm = String(query).trim().replace(/\s+/g, " ").toLowerCase();
  const b = opts.bias ? `${opts.bias.lat.toFixed(2)},${opts.bias.lng.toFixed(2)}` : "";
  const key = "geo_" + createHash("sha256").update(norm + "|" + b).digest("hex").slice(0, 40);
  const hit = await stores.limites.get(key, { type: "json" });
  if (hit?.lat != null && Date.now() - hit.at < GUARDAR_DIAS * 86400000) return { lat: hit.lat, lng: hit.lng, label: hit.label };
  const r = await buscarDireccion(query, opts);
  if (r) await stores.limites.setJSON(key, { ...r, at: Date.now() });
  return r;
}
