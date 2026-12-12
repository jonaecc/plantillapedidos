// Capa de datos: configuración, productos, pedidos (activos y archivados), cupos por día y clientes.
// stores = makeStores(getStore) (Netlify Blobs, o un reemplazo igual en los tests).
import { createHash, timingSafeEqual } from "node:crypto";
import {
  DEFAULT_CONFIG, DEFAULT_PRODUCTS, addDays, applyToLedger, capacityError, emptyLedger, normalizeConfig,
  normalizeProducts, todayAR, waDigits,
} from "../../public/shared/rules.mjs";

// ---------- Configuración y productos ----------
export async function loadConfig(stores) {
  const raw = await stores.config.get("settings", { type: "json" });
  return normalizeConfig(raw ?? DEFAULT_CONFIG).config;
}
// "Versión" de los ajustes guardados (el etag): la pantalla de Ajustes la manda al guardar, y si otra persona (u otra pestaña)
// guardó en el medio, el servidor avisa en vez de pisar sus cambios. "0" = todavía no hay ajustes guardados.
export async function configVersion(stores) {
  const cur = await stores.config.getWithMetadata("settings", { type: "json" });
  return cur?.etag ?? "0";
}
// Con version: guarda solo si los ajustes siguen en esa versión (devuelve { ok: false } si cambiaron). Sin version: guarda siempre.
export async function saveConfig(stores, cfg, { version } = {}) {
  if (version == null) {
    await stores.config.setJSON("settings", cfg);
    return { ok: true, version: await configVersion(stores) };
  }
  const res = version === "0"
    ? await stores.config.setJSON("settings", cfg, { onlyIfNew: true })
    : await stores.config.setJSON("settings", cfg, { onlyIfMatch: version });
  return res.modified ? { ok: true, version: res.etag ?? (await configVersion(stores)) } : { ok: false };
}

export async function loadProducts(stores) {
  const raw = await stores.config.get("productos", { type: "json" });
  return normalizeProducts(raw ?? DEFAULT_PRODUCTS);
}
export async function saveProducts(stores, list, now = new Date()) {
  const hoy = todayAR(now);
  // Las marcas de "agotado" de días que ya pasaron no sirven más
  const clean = normalizeProducts(list).map((p) => ({ ...p, agotado: p.agotado.filter((d) => d >= hoy) }));
  await stores.config.setJSON("productos", clean);
  return clean;
}

// Cambia la lista de productos sin pisar lo que otro haya guardado en el medio (por ejemplo, dos "agotado" desde dos celulares).
// Lee la lista, aplica fn y guarda solo si sigue igual; si no, vuelve a leer y a aplicar fn.
// fn(list) modifica la lista; si devuelve { error, status } se corta sin guardar. Devuelve { list } o { error, status }.
export async function updateProducts(stores, fn, now = new Date()) {
  const hoy = todayAR(now);
  for (let i = 0; i < 12; i++) {
    const cur = await stores.config.getWithMetadata("productos", { type: "json" });
    const list = normalizeProducts(cur?.data ?? DEFAULT_PRODUCTS);
    const cut = fn(list);
    if (cut?.error) return cut;
    // Las marcas de "agotado" de días que ya pasaron no sirven más
    const clean = normalizeProducts(list).map((p) => ({ ...p, agotado: p.agotado.filter((d) => d >= hoy) }));
    const res = cur
      ? await stores.config.setJSON("productos", clean, { onlyIfMatch: cur.etag })
      : await stores.config.setJSON("productos", clean, { onlyIfNew: true });
    if (res.modified) return { list: clean };
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

// ---------- Códigos de pedido ----------
// 6 caracteres fáciles de dictar por teléfono (sin I, L, O, 0 ni 1)
const CODE_ALFA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_RE = /^[A-HJKMNP-Z2-9]{6}$/;
export const TOKEN_RE = /^[a-km-np-z2-9]{16}$/;
export const KEY_RE = /^\d{4}-\d{2}-\d{2}_[A-HJKMNP-Z2-9]{6}$/;
export const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_ALFA[b % CODE_ALFA.length]).join("");
export const orderKey = (date, code) => `${date}_${code}`;
// Compara la clave secreta de un pedido sin que el tiempo de respuesta delate cuántas letras coinciden
export const tokenOk = (guardado, recibido) => {
  const a = Buffer.from(String(guardado ?? "")), b = Buffer.from(String(recibido ?? ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
};

// El índice "codigos" dice dónde está cada pedido (sirve para el link de seguimiento y para Mercado Pago)
export const setIndex = (stores, code, key, archived) => stores.codigos.setJSON(code, { key, archived });

export async function findOrder(stores, code) {
  if (!CODE_RE.test(String(code))) return null;
  const idx = await stores.codigos.get(code, { type: "json" });
  if (!idx) return null;
  const store = idx.archived ? stores.archivo : stores.pedidos;
  const cur = await store.getWithMetadata(idx.key, { type: "json" });
  // etag = "versión" del pedido que se leyó: sirve para guardar solo si nadie lo cambió mientras tanto (onlyIfMatch)
  return cur?.data ? { key: idx.key, rec: cur.data, archived: !!idx.archived, etag: cur.etag } : null;
}

// ---------- Cupos por día ----------
// Un "libro" por día con lo ya comprometido. Se actualiza con escritura condicional (etag):
// si dos personas compran a la vez, una de las dos escrituras falla, se vuelve a leer y se recalcula. Nunca se vende de más.
const ledgerKey = (date) => "dia_" + date;
export async function readLedger(stores, date) {
  return (await stores.cupos.get(ledgerKey(date), { type: "json" })) || emptyLedger();
}

async function updateLedger(stores, date, fn) {
  for (let i = 0; i < 12; i++) {
    const cur = await stores.cupos.getWithMetadata(ledgerKey(date), { type: "json" });
    const r = fn(cur?.data || emptyLedger());
    if (r.error) return r;
    const res = cur
      ? await stores.cupos.setJSON(ledgerKey(date), r.ledger, { onlyIfMatch: cur.etag })
      : await stores.cupos.setJSON(ledgerKey(date), r.ledger, { onlyIfNew: true });
    if (res.modified) return { ok: true };
    await new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1)));
  }
  return { error: "Hay mucha gente pidiendo en este momento. Probá de nuevo en unos segundos." };
}

// force = cargar aunque supere el cupo (solo desde el panel, a pedido de quien administra)
export const reserveCapacity = (stores, cfg, products, date, need, { force = false } = {}) =>
  updateLedger(stores, date, (l) => {
    const e = force ? null : capacityError(cfg, products, l, need);
    return e ? { error: e } : { ledger: applyToLedger(l, need, 1) };
  });
export const releaseCapacity = (stores, date, need) => updateLedger(stores, date, (l) => ({ ledger: applyToLedger(l, need, -1) }));

// ---------- Pedidos ----------
// El ciclo de vida (crear, cobrar, mover, cancelar, vencer, revivir) está en pedido.mjs; acá solo se lee y se guarda en bruto.
export const OCUPADO = "Hay mucha actividad en este momento. Probá de nuevo en unos segundos.";
export const pausa = (i) => new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1))); // espera antes de reintentar

// Lee de a tandas para no abrir cientos de conexiones juntas.
async function mapChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

// Todos los pedidos (activos y, si se pide, archivados) con fecha dentro de [from, to].
// Las claves empiezan con la fecha: se filtra por clave antes de leer cada pedido.
export async function readRange(stores, from, to = "9999-12-31", { archived = true } = {}) {
  const inRange = ({ key }) => key.slice(0, 10) >= from && key.slice(0, 10) <= to;
  const [act, arc] = await Promise.all([stores.pedidos.list(), archived ? stores.archivo.list() : { blobs: [] }]);
  const rows = await mapChunks(
    [
      ...act.blobs.filter(inRange).map((b) => ({ key: b.key, store: stores.pedidos, archived: false })),
      ...arc.blobs.filter(inRange).map((b) => ({ key: b.key, store: stores.archivo, archived: true })),
    ],
    25,
    async ({ key, store, archived }) => {
      const v = await store.get(key, { type: "json" });
      return v ? { key, ...v, ...(archived ? { archived: true } : {}) } : null;
    }
  );
  return rows.filter(Boolean).sort((a, b) => (a.date + a.franja.desde + a.created).localeCompare(b.date + b.franja.desde + b.created));
}

// ---------- Clientes (se arman a partir de los pedidos del último año) ----------
export const CLIENT_WINDOW_DAYS = 365;
export const RECONTACT_AFTER_DAYS = 45;
const VIVOS = ["pendiente", "confirmado", "listo"];

export async function buildClients(stores, now = new Date()) {
  const hoy = todayAR(now);
  const records = await readRange(stores, addDays(hoy, -CLIENT_WINDOW_DAYS));
  const notes = (await stores.clientes.get("notas", { type: "json" })) || {};
  const map = new Map();
  for (const r of records) {
    if (!r.phone) continue;
    const key = waDigits(r.phone) || r.phone;
    const c = map.get(key) || { key, name: r.name, phone: r.phone, pedidos: 0, gastado: 0, noRetiro: 0, cancelados: 0, upcoming: null, last: null, history: [] };
    c.name = r.name;
    c.phone = r.phone;
    if (r.modo === "envio" && r.direccion) c.direccion = r.direccion;
    c.history.push({ code: r.code, date: r.date, total: r.total, status: r.status, items: r.items.map((i) => `${i.qty}× ${i.n}`).join(", ") });
    if (r.status === "entregado") { c.pedidos++; c.gastado += r.total; c.last = { date: r.date }; }
    if (r.status === "no_retiro") c.noRetiro++;
    if (r.status === "cancelado") c.cancelados++;
    if (!r.archived && r.date >= hoy && VIVOS.includes(r.status) && !c.upcoming) c.upcoming = { date: r.date, code: r.code };
    map.set(key, c);
  }
  const limite = addDays(hoy, -RECONTACT_AFTER_DAYS);
  return [...map.values()]
    .map((c) => ({ ...c, notes: notes[c.key] || "", recontact: !c.upcoming && !!c.last && c.last.date <= limite, history: c.history.slice(-15).reverse() }))
    .sort((a, b) => (b.upcoming?.date || b.last?.date || "").localeCompare(a.upcoming?.date || a.last?.date || ""));
}

// Devuelve false si no pudo guardar porque había demasiada actividad a la vez.
export async function saveClientNote(stores, key, note) {
  for (let i = 0; i < 12; i++) {
    const cur = await stores.clientes.getWithMetadata("notas", { type: "json" });
    const all = cur?.data || {};
    if (note) all[key] = note;
    else delete all[key];
    const res = cur
      ? await stores.clientes.setJSON("notas", all, { onlyIfMatch: cur.etag })
      : await stores.clientes.setJSON("notas", all, { onlyIfNew: true });
    if (res.modified) return true;
    await pausa(i);
  }
  return false;
}

// ---------- Topes por día (pedidos por red, consultas al mapa) ----------
// Se toma un lugar con escritura condicional: una ráfaga de pedidos a la vez no puede pasar el tope.
// Devuelve true si había lugar y se tomó. Con demasiada gente a la vez devuelve false (frenar es más seguro que dejar pasar).
export async function takeSlot(limites, key, max) {
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const used = Number(cur?.data) || 0;
    if (used >= max) return false;
    const res = cur
      ? await limites.setJSON(key, used + 1, { onlyIfMatch: cur.etag })
      : await limites.setJSON(key, used + 1, { onlyIfNew: true });
    if (res.modified) return true;
    await pausa(i);
  }
  return false;
}

// Devuelve un lugar tomado (por ejemplo, si el pedido no llegó a crearse): no gasta el tope de la persona.
export async function giveSlot(limites, key) {
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const used = Number(cur?.data) || 0;
    if (!cur || used <= 0) return;
    const res = await limites.setJSON(key, used - 1, { onlyIfMatch: cur.etag });
    if (res.modified) return;
    await pausa(i);
  }
}

// ---------- Reintentos de un mismo pedido ----------
// La tienda manda una clave por cada intento de compra. Si el mismo pedido llega otra vez (se cortó internet, doble toque),
// se devuelve el que ya se creó en lugar de crear otro. La clave se guarda junto con lo pedido: si algo cambia, es otro pedido.
export const INTENTO_RE = /^[a-f0-9]{32}$/;
export const INTENTO_VENCE_MS = 60000; // un intento sin pedido después de este tiempo quedó cortado: se puede volver a tomar
export const claveIntento = (body) =>
  INTENTO_RE.test(String(body?.intento ?? "")) ? "intento_" + createHash("sha256").update(JSON.stringify(body)).digest("hex") : null;

// Toma el intento de forma atómica. Devuelve { tomado: true }, { code } (ya hay un pedido) o { enCurso: true }.
export async function tomarIntento(limites, clave, now = Date.now()) {
  const nuevo = await limites.setJSON(clave, { at: now }, { onlyIfNew: true });
  if (nuevo.modified) return { tomado: true };
  const cur = await limites.getWithMetadata(clave, { type: "json" });
  if (!cur) return { enCurso: true };
  if (cur.data?.code) return { code: cur.data.code };
  if (now - cur.data?.at < INTENTO_VENCE_MS) return { enCurso: true };
  const res = await limites.setJSON(clave, { at: now }, { onlyIfMatch: cur.etag });
  return res.modified ? { tomado: true } : { enCurso: true };
}
export const anotarIntento = (limites, clave, code, now = Date.now()) => limites.setJSON(clave, { at: now, code });
export const soltarIntento = (limites, clave) => limites.delete(clave);
