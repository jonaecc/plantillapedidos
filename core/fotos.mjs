// Fotos: se suben desde el panel (achicadas en el navegador) y se sirven en /fotos/<id>.
import { json } from "./http.mjs";

// Sin letras ni números que se confunden (l, 1, o, 0). Todo en minúscula: tiene que cumplir FOTO_ID_RE.
const ALFA = "abcdefghijkmnpqrstuvwxyz23456789";
const nuevoId = (n = 20) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ALFA[b % ALFA.length]).join("");

export const MAX_FOTO_BYTES = 900 * 1024; // el panel las achica a ~1200 px antes de subirlas
export const FOTO_ID_RE = /^[a-z0-9]{10,40}$/;

// Se mira el contenido real del archivo (no lo que dice el navegador): solo JPG, PNG o WebP
export function imageType(buf) {
  const b = new Uint8Array(buf.slice(0, 12));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

// Guarda una foto. Devuelve { id } o { error, status }
export async function saveFoto(stores, req) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_FOTO_BYTES) return { error: "La foto es muy pesada (máximo 900 KB).", status: 413 };
  const buf = await req.arrayBuffer();
  if (!buf.byteLength) return { error: "No llegó ninguna foto.", status: 400 };
  if (buf.byteLength > MAX_FOTO_BYTES) return { error: "La foto es muy pesada (máximo 900 KB).", status: 413 };
  const type = imageType(buf);
  if (!type) return { error: "Usá una foto en formato JPG, PNG o WebP.", status: 415 };
  const id = nuevoId(20);
  await stores.fotos.set(id, buf, { metadata: { type } });
  return { id };
}

export const deleteFoto = (stores, id) => (FOTO_ID_RE.test(String(id || "")) ? stores.fotos.delete(id) : null);

// GET /fotos/<id>: pública. Cada foto nueva tiene un id nuevo, así que se puede guardar en caché para siempre.
export function createFotoHandler(stores) {
  return async (req, context = {}) => {
    if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "Método no permitido." }, 405);
    const id = context.params?.id || new URL(req.url).pathname.split("/").pop();
    if (!FOTO_ID_RE.test(String(id))) return new Response("No encontrada", { status: 404 });
    const r = await stores.fotos.getWithMetadata(id, { type: "arrayBuffer" });
    if (!r?.data) return new Response("No encontrada", { status: 404, headers: { "cache-control": "no-store" } });
    const type = ["image/jpeg", "image/png", "image/webp"].includes(r.metadata?.type) ? r.metadata.type : "application/octet-stream";
    return new Response(req.method === "HEAD" ? null : r.data, {
      status: 200,
      headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
    });
  };
}
