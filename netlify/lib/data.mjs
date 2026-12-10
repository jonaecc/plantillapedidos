// Capa de datos: configuración, productos, pedidos (activos y archivados), cupos por día y clientes.
// stores = makeStores(getStore) (Netlify Blobs, o un reemplazo igual en los tests).
import { timingSafeEqual } from "node:crypto";
import {
  DEFAULT_CONFIG, DEFAULT_PRODUCTS, addDays, applyToLedger, capacityError, emptyLedger, needOf, normalizeConfig,
  normalizeProducts, randomId, todayAR, upfront, waDigits,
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
const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_ALFA[b % CODE_ALFA.length]).join("");
export const orderKey = (date, code) => `${date}_${code}`;
// Compara la clave secreta de un pedido sin que el tiempo de respuesta delate cuántas letras coinciden
export const tokenOk = (guardado, recibido) => {
  const a = Buffer.from(String(guardado ?? "")), b = Buffer.from(String(recibido ?? ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
};

// El índice "codigos" dice dónde está cada pedido (sirve para el link de seguimiento y para Mercado Pago)
const setIndex = (stores, code, key, archived) => stores.codigos.setJSON(code, { key, archived });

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
export function buildOrder(value, cfg, { code, token, source = "web", now = Date.now(), pagado = 0 }) {
  const adelanto = source === "web" ? upfront(cfg, value.metodo, value.total, value.modo) : 0;
  const pagadoOk = Math.max(0, Math.min(value.total, Math.round(Number(pagado) || 0)));
  return {
    code, token, created: now, source,
    date: value.date, modo: value.modo, franja: value.franja, zona: value.zona, direccion: value.direccion,
    name: value.name, phone: value.phone, nota: value.nota,
    items: value.items, units: value.units, subtotal: value.subtotal, envio: value.envio, total: value.total,
    // Efectivo (o carga manual): confirmado de entrada. Mercado Pago / transferencia: pendiente hasta que se acredite el pago.
    status: adelanto > 0 ? "pendiente" : "confirmado",
    pago: { metodo: value.metodo, adelanto, pagado: pagadoOk, paid: adelanto === 0, paidAt: pagadoOk ? now : null, paymentId: null, review: null, holdUntil: null, payUrl: null },
    notaInterna: "",
    avisos: {},
  };
}

// Reserva el cupo, inventa un código único y guarda el pedido. Devuelve { key, rec } o { error, cupo: true }.
export async function createOrder(stores, cfg, products, value, { source = "web", now = Date.now(), force = false, pagado = 0 } = {}) {
  const need = { franja: value.franja.id, units: value.units };
  const cap = await reserveCapacity(stores, cfg, products, value.date, need, { force });
  if (cap.error) return { error: cap.error, cupo: true };
  let code;
  for (let i = 0; i < 20 && !code; i++) {
    const c = randomCode();
    const res = await stores.codigos.setJSON(c, { key: orderKey(value.date, c), archived: false }, { onlyIfNew: true });
    if (res.modified) code = c;
  }
  if (!code) {
    await releaseCapacity(stores, value.date, need);
    return { error: "No pudimos registrar el pedido. Probá de nuevo." };
  }
  const rec = buildOrder(value, cfg, { code, token: randomId("", 16), source, now, pagado });
  const key = orderKey(value.date, code);
  await stores.pedidos.setJSON(key, rec);
  return { key, rec };
}

const OCUPADO = "Hay mucha actividad en este momento. Probá de nuevo en unos segundos.";
const pausa = (i) => new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1))); // espera antes de reintentar

// Cambia un pedido vivo sin pisar lo que otro haya guardado en el medio (un pago que entra, otra acción del panel).
// Lee el pedido, aplica fn y guarda solo si sigue igual que cuando se leyó; si no, vuelve a leer y a aplicar fn.
// fn(rec) modifica rec; si devuelve { error, status } se corta sin guardar. Devuelve { key, rec } o { error, status }.
export async function updateOrder(stores, code, fn) {
  for (let i = 0; i < 12; i++) {
    const found = await findOrder(stores, code);
    if (!found) return { error: "Ese pedido ya no existe.", status: 404 };
    if (await settleOrder(stores, found)) { await pausa(i); continue; }
    if (found.archived) return { error: "Ese pedido está cancelado.", status: 400 };
    const rec = structuredClone(found.rec);
    const cut = fn(rec);
    if (cut?.error) return cut;
    const res = await stores.pedidos.setJSON(found.key, rec, { onlyIfMatch: found.etag });
    if (res.modified) return { key: found.key, rec };
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

// Deshace un pedido recién creado (por ejemplo si no se pudo armar el cobro)
export async function discardOrder(stores, key, rec) {
  await stores.pedidos.delete(key);
  await stores.codigos.delete(rec.code);
  await releaseCapacity(stores, rec.date, needOf(rec));
}

// Cancela: se archiva (para no perder el historial ni las métricas) y se libera el cupo.
// Primero se MARCA el pedido como cancelado con una escritura condicional: si en el medio entró un pago, lo tocó el panel o ya
// lo canceló otro, la marca falla y no se cancela nada (devuelve false: hay que volver a mirar el pedido).
// Solo quien logra la marca archiva y libera el cupo, así un pedido nunca libera su cupo dos veces.
// found = { key, rec, etag } tal como lo devuelve findOrder.
export async function archiveOrder(stores, found, reason = "panel", now = Date.now()) {
  const marcado = { ...found.rec, status: "cancelado", cancelReason: reason, canceledAt: now };
  const res = await stores.pedidos.setJSON(found.key, marcado, { onlyIfMatch: found.etag });
  if (!res.modified) return false;
  await finishArchive(stores, found.key, marcado);
  return true;
}

// Segunda parte de cancelar: pasa el pedido marcado al archivo y libera el cupo. Se puede repetir sin riesgo (por ejemplo, para
// terminar una cancelación que se cortó a la mitad): solo quien logra cambiar el índice libera el cupo.
// Antes de cambiar el índice se comprueba que el pedido siga marcado como cancelado y que el índice sea el mismo que se miró
// al principio: si otro ya terminó (y hasta reactivó el pedido por un pago tardío), no se hace nada.
export async function finishArchive(stores, key, marcado) {
  const idx = await stores.codigos.getWithMetadata(marcado.code, { type: "json" });
  if (!idx || idx.data?.archived) return false;
  const vivo = await stores.pedidos.get(key, { type: "json" });
  if (vivo?.status !== "cancelado" || vivo.canceledAt !== marcado.canceledAt) return false;
  await stores.archivo.setJSON(key, marcado);
  const flip = await stores.codigos.setJSON(marcado.code, { key, archived: true }, { onlyIfMatch: idx.etag });
  if (!flip.modified) {
    // Si otro ya terminó y el pedido hasta volvió a la vida (pago tardío), la copia que escribimos en el archivo sobra
    const ahora = await stores.codigos.get(marcado.code, { type: "json" });
    if (!ahora?.archived) {
      const copia = await stores.archivo.get(key, { type: "json" });
      if (copia?.canceledAt === marcado.canceledAt) await stores.archivo.delete(key);
    }
    return false;
  }
  await stores.pedidos.delete(key);
  await stores.limites.delete("hold_" + marcado.code);
  await releaseCapacity(stores, marcado.date, needOf(marcado));
  return true;
}

// Cancelar desde el panel: reintenta si el pedido cambió justo en ese momento. Devuelve { ok } o { error, status }.
export async function cancelOrder(stores, code, reason = "panel", now = Date.now()) {
  for (let i = 0; i < 12; i++) {
    const found = await findOrder(stores, code);
    if (!found) return { error: "Ese pedido ya no existe.", status: 404 };
    if (await settleOrder(stores, found)) { await pausa(i); continue; }
    if (found.archived) return { error: "Ese pedido está cancelado.", status: 400 };
    if (await archiveOrder(stores, found, reason, now)) return { ok: true };
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

// Vuelve a activar un pedido archivado (pago que llegó tarde). Devuelve true si se pudo.
export async function reviveOrder(stores, cfg, products, key, rec) {
  const cap = await reserveCapacity(stores, cfg, products, rec.date, needOf(rec));
  if (cap.error) return false;
  const res = await stores.pedidos.setJSON(key, rec, { onlyIfNew: true });
  if (!res.modified) {
    await releaseCapacity(stores, rec.date, needOf(rec));
    return false;
  }
  await stores.archivo.delete(key);
  await setIndex(stores, rec.code, key, false);
  return true;
}

// Si el pedido quedó a medio cancelar o a medio mover (por ejemplo, porque se cortó el servidor), lo termina.
// Devuelve true si había algo que terminar: hay que volver a leer el pedido.
export async function settleOrder(stores, found) {
  if (!found || found.archived) return false;
  if (found.rec.status === "cancelado") { await finishArchive(stores, found.key, found.rec); return true; }
  if (found.rec.moving) { await finishMove(stores, found.key, found.rec); return true; }
  return false;
}

// Cambia la fecha o la franja (la clave cambia porque empieza con la fecha). found = { key, rec, etag } de findOrder.
// Si la fecha cambia, el pedido se MARCA primero como "moviéndose" con una escritura condicional (si en el medio entró un pago,
// una devolución, una nota o una cancelación, la marca falla y no se mueve nada: devuelve { conflict: true }) y después se
// copia a la fecha nueva, se cambia el índice y se borra el viejo. Si se corta a la mitad, lo termina el próximo que toque el pedido.
export async function moveOrder(stores, cfg, products, found, { date, franja }, { force = false } = {}) {
  const { key, rec, etag } = found;
  const need = { franja: franja.id, units: rec.units };
  const cap = await reserveCapacity(stores, cfg, products, date, need, { force });
  if (cap.error) return { error: cap.error, cupo: true };
  const moved = { ...rec, date, franja, movedFrom: { date: rec.date, franja: rec.franja }, movedAt: Date.now(), avisos: { ...rec.avisos, recordatorio: null } };
  const newKey = orderKey(date, rec.code);
  const marca = newKey === key ? moved : { ...rec, moving: { to: newKey, rec: moved } };
  const res = await stores.pedidos.setJSON(key, marca, { onlyIfMatch: etag });
  if (!res.modified) {
    await releaseCapacity(stores, date, need); // se devuelve el lugar que se había reservado en la fecha nueva
    return { conflict: true };
  }
  if (newKey === key) await releaseCapacity(stores, rec.date, needOf(rec)); // misma fecha, otra franja: un solo registro
  else await finishMove(stores, key, marca);
  return { key: newKey, rec: moved };
}

// Segunda parte de mover: copia el pedido a la fecha nueva, cambia el índice y borra el viejo. Se puede repetir sin riesgo:
// solo quien logra cambiar el índice libera el cupo de la fecha vieja, y no hace nada si el pedido ya cambió de situación.
export async function finishMove(stores, key, marca) {
  const { to, rec: moved } = marca.moving;
  const idx = await stores.codigos.getWithMetadata(marca.code, { type: "json" });
  if (!idx || idx.data?.archived || idx.data?.key !== key) return false;
  const vivo = await stores.pedidos.get(key, { type: "json" });
  if (vivo?.moving?.to !== to || vivo.moving.rec.movedAt !== moved.movedAt) return false;
  const nuevo = await stores.pedidos.setJSON(to, moved, { onlyIfNew: true });
  const flip = await stores.codigos.setJSON(marca.code, { key: to, archived: false }, { onlyIfMatch: idx.etag });
  if (!flip.modified) {
    // Si la copia la escribimos nosotros y el pedido ya no está ahí (otro lo canceló o lo movió), esa copia sobra
    if (nuevo.modified) {
      const ahora = await stores.codigos.get(marca.code, { type: "json" });
      if (ahora?.key !== to || ahora.archived) await stores.pedidos.delete(to);
    }
    return false;
  }
  await stores.pedidos.delete(key);
  await releaseCapacity(stores, marca.date, needOf(marca));
  return true;
}

// Reprogramar desde el panel: reintenta si el pedido cambió justo en ese momento.
// check(rec) puede devolver { error, status } para cortar (se evalúa con el pedido tal como está en cada intento).
export async function rescheduleOrder(stores, cfg, products, code, { date, franja }, { force = false, check } = {}) {
  for (let i = 0; i < 12; i++) {
    const found = await findOrder(stores, code);
    if (!found) return { error: "Ese pedido ya no existe.", status: 404 };
    if (await settleOrder(stores, found)) { await pausa(i); continue; }
    if (found.archived) return { error: "Ese pedido está cancelado.", status: 400 };
    const cut = check?.(found.rec);
    if (cut?.error) return cut;
    const r = await moveOrder(stores, cfg, products, found, { date, franja }, { force });
    if (!r.conflict) return r;
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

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
