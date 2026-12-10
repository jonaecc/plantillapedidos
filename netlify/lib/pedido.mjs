// Ciclo de vida de un pedido: nace, se cobra, cambia de estado, se mueve de fecha, se cancela, vence o revive.
// Todo lo que decide "en qué estado queda un pedido y qué pasa con su cupo" vive acá, para que la tienda, el panel y
// Mercado Pago no puedan contradecirse. Quien llama no toca el cupo ni la espera de pago (hold): lo hace este módulo.
// Los cambios sobre un pedido vivo guardan con escritura condicional (etag) y las operaciones de dos tiempos
// (cancelar, mover) se pueden terminar si se cortan a la mitad: no se cambia nada de eso al moverlo de lugar.
//
//   createOrder    → pedido nuevo (web o cargado a mano), con el cupo ya guardado.
//   startPayment   → deja armado el cobro con Mercado Pago y la espera de pago.
//   discardOrder   → deshace un pedido recién creado (no se pudo armar el cobro).
//   updateOrder    → cambio genérico de un pedido vivo (avisos, notas) sin pisar lo que entre en el medio.
//   changeStatus   → cambio de estado desde el panel, con sus reglas.
//   recordPayment  → quien administra marca lo cobrado (o lo desmarca).
//   rescheduleOrder→ cambia la fecha o la franja (mueve también el cupo).
//   cancelOrder    → cancelar desde el panel (libera el cupo).
//   releaseExpired → cancela los que vencieron sin pagar.
//   applyPayment   → un pago YA consultado a Mercado Pago entra al pedido.
import { STATUSES, needOf, randomId, upfront } from "../../public/shared/rules.mjs";
import {
  OCUPADO, findOrder, loadConfig, loadProducts, orderKey, pausa, randomCode, releaseCapacity, reserveCapacity, setIndex, tokenOk,
} from "./data.mjs";
import { GRACE_MINUTES, parseRef, saveOrphan } from "./mp.mjs";

const ESTADOS_PANEL = STATUSES.filter((s) => s !== "cancelado"); // cancelar es una acción aparte (libera el cupo)

// ---------- Cupos guardados mientras se paga (privado: nadie más toca estas claves) ----------
const holdKey = (code) => "hold_" + code;
const addHold = (stores, code, until) => stores.limites.setJSON(holdKey(code), { code, until });
const removeHold = (stores, code) => stores.limites.delete(holdKey(code));

// ---------- Nacimiento, cambios y cancelación ----------
function buildOrder(value, cfg, { code, token, source = "web", now = Date.now(), pagado = 0 }) {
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
  await removeHold(stores, rec.code);
  await releaseCapacity(stores, rec.date, needOf(rec));
}

// Cancela: se archiva (para no perder el historial ni las métricas) y se libera el cupo.
// Primero se MARCA el pedido como cancelado con una escritura condicional: si en el medio entró un pago, lo tocó el panel o ya
// lo canceló otro, la marca falla y no se cancela nada (devuelve false: hay que volver a mirar el pedido).
// Solo quien logra la marca archiva y libera el cupo, así un pedido nunca libera su cupo dos veces.
// found = { key, rec, etag } tal como lo devuelve findOrder.
async function archiveOrder(stores, found, reason = "panel", now = Date.now()) {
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
async function finishArchive(stores, key, marcado) {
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
  await removeHold(stores, marcado.code);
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
async function reviveOrder(stores, cfg, products, key, rec) {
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
async function settleOrder(stores, found) {
  if (!found || found.archived) return false;
  if (found.rec.status === "cancelado") { await finishArchive(stores, found.key, found.rec); return true; }
  if (found.rec.moving) { await finishMove(stores, found.key, found.rec); return true; }
  return false;
}

// Cambia la fecha o la franja (la clave cambia porque empieza con la fecha). found = { key, rec, etag } de findOrder.
// Si la fecha cambia, el pedido se MARCA primero como "moviéndose" con una escritura condicional (si en el medio entró un pago,
// una devolución, una nota o una cancelación, la marca falla y no se mueve nada: devuelve { conflict: true }) y después se
// copia a la fecha nueva, se cambia el índice y se borra el viejo. Si se corta a la mitad, lo termina el próximo que toque el pedido.
async function moveOrder(stores, cfg, products, found, { date, franja }, { force = false } = {}) {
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
async function finishMove(stores, key, marca) {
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

// Deja armado el cobro con Mercado Pago: guarda el link y hasta cuándo se espera el pago.
// Primero se anota la espera y después el pedido: así nunca queda un pendiente que nadie vaya a liberar.
export async function startPayment(stores, key, rec, { holdUntil, prefId, payUrl }) {
  rec.pago = { ...rec.pago, holdUntil, prefId, payUrl };
  await addHold(stores, rec.code, holdUntil);
  await stores.pedidos.setJSON(key, rec);
  return rec;
}

// ---------- Cambios desde el panel ----------
// Devuelven { key, rec } (ya guardado) o { error, status }. hoy = "AAAA-MM-DD" de hoy en Argentina.
export async function changeStatus(stores, code, { estado, cobrado = false }, { now = Date.now(), hoy }) {
  if (!ESTADOS_PANEL.includes(estado)) return { error: "Estado inválido.", status: 400 };
  const r = await updateOrder(stores, code, (rec) => {
    if ((estado === "entregado" || estado === "no_retiro") && rec.date > hoy) return { error: "Todavía no llegó el día de este pedido.", status: 400 };
    rec.status = estado;
    if (estado === "entregado" && cobrado === true) rec.pago = { ...rec.pago, pagado: rec.total, paidAt: rec.pago.paidAt || now };
  });
  if (!r.error && estado !== "pendiente") await removeHold(stores, code); // ya no hay que liberarlo solo
  return r;
}

// Quien administra registra lo cobrado: la seña/adelanto, el total o nada.
export async function recordPayment(stores, code, monto, now = Date.now()) {
  if (!["nada", "adelanto", "total"].includes(monto)) return { error: "Monto inválido.", status: 400 };
  const r = await updateOrder(stores, code, (rec) => {
    const p = rec.pago;
    if (monto === "nada") rec.pago = { ...p, pagado: 0, paid: p.adelanto === 0, paidAt: null, review: null };
    else if (monto === "adelanto") rec.pago = { ...p, pagado: Math.max(p.pagado || 0, p.adelanto), paid: true, paidAt: now, review: null };
    else rec.pago = { ...p, pagado: rec.total, paid: true, paidAt: now, review: null };
    if (rec.pago.paid && rec.status === "pendiente") rec.status = "confirmado";
  });
  if (!r.error && r.rec.pago.paid) await removeHold(stores, code);
  return r;
}

// ---------- Vencimiento ----------
// Cancela los pedidos con pago pendiente que ya vencieron y libera su cupo. Se llama cada vez que alguien mira la disponibilidad.
export async function releaseExpired(stores, now = Date.now()) {
  const { blobs } = await stores.limites.list({ prefix: "hold_" });
  let released = 0;
  for (const { key } of blobs) {
    const h = await stores.limites.get(key, { type: "json" });
    if (!h) continue;
    if (h.until + GRACE_MINUTES * 60000 > now) continue;
    const found = await findOrder(stores, h.code);
    if (found && !found.archived) {
      const { rec } = found;
      if (await settleOrder(stores, found)) {
        // una cancelación o un cambio de fecha que se cortó a la mitad: se termina (y en la próxima vuelta se vuelve a mirar)
      } else if (rec.pago.metodo === "mercadopago" && !rec.pago.paid && !rec.pago.review && rec.status === "pendiente") {
        // Si justo entró un pago (o alguien tocó el pedido), no se cancela: queda la espera y se revisa en la próxima vuelta
        if (!(await archiveOrder(stores, found, "sin_pago", now))) continue;
        released++;
      }
    }
    await stores.limites.delete(key);
  }
  return released;
}

// ---------- Pagos de Mercado Pago ----------
// Aplica un pago YA CONSULTADO a la API. Devuelve { outcome }:
// confirmed | already | review | refunded | pending | failed | revived | orphan | ignored
// Leer el pedido, decidir y guardarlo no es una sola operación: dos avisos que llegan a la vez podrían leer "sin pagar" los dos
// y el segundo pisaría al primero. Por eso cada guardado es condicional (solo si el pedido sigue igual que cuando se leyó);
// si otro aviso ganó, se vuelve a leer y se decide de nuevo (ahí el segundo pago pasa a "already" o a "pago_doble").
export async function applyPayment(stores, pay, now = Date.now()) {
  for (let i = 0; i < 12; i++) {
    const r = await applyPaymentOnce(stores, pay, now);
    if (!r.conflict) return r;
    await new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1)));
  }
  // Nunca se descarta un pago en silencio: el aviso responde error y Mercado Pago lo vuelve a mandar
  throw new Error("applyPayment_conflict");
}

async function applyPaymentOnce(stores, pay, now) {
  const ref = parseRef(pay?.external_reference);
  if (!ref) return { outcome: "ignored" };
  const pid = String(pay.id);
  const approved = pay.status === "approved";
  const amountOk = (rec) => pay.currency_id === "ARS" && Math.abs(Number(pay.transaction_amount) - rec.pago.adelanto) < 0.01;

  const found = await findOrder(stores, ref.code);
  // Pedido a medio cancelar o a medio mover: se termina y se vuelve a mirar (si se canceló, el pago cuenta como pago tardío)
  if (await settleOrder(stores, found)) return { conflict: true };
  const valid = found && tokenOk(found.rec.token, ref.token) && found.rec.pago?.metodo === "mercadopago";

  if (valid && !found.archived) {
    const { key, rec } = found;
    const p = rec.pago;
    // Guarda solo si el pedido sigue en la versión que leímos; si no, hay que volver a empezar
    const save = async () => (await stores.pedidos.setJSON(key, rec, { onlyIfMatch: found.etag })).modified;
    if (p.paid && p.paymentId === pid && approved) return { outcome: "already", pedido: rec };

    if (p.paymentId === pid && (pay.status === "refunded" || pay.status === "charged_back")) {
      rec.pago = { ...p, paid: false, pagado: 0, review: { reason: "devuelto", paymentId: pid } };
      if (!(await save())) return { conflict: true };
      return { outcome: "refunded", pedido: rec };
    }
    if (approved) {
      if (p.paid && p.paymentId && p.paymentId !== pid) {
        // Segundo pago aprobado para un pedido ya pagado: se avisa para devolverlo
        await saveOrphan(stores, pay, rec, "pago_doble", now);
        return { outcome: "orphan" };
      }
      if (!amountOk(rec)) {
        // pagó otro monto: no se confirma solo, queda marcado para que lo resuelva quien administra
        rec.pago = { ...p, review: { reason: "monto", paymentId: pid, paid: Number(pay.transaction_amount), expected: p.adelanto } };
        if (!(await save())) return { conflict: true };
        return { outcome: "review", pedido: rec };
      }
      rec.pago = { ...p, paid: true, pagado: Math.max(p.pagado || 0, p.adelanto), paidAt: now, paymentId: pid, review: null };
      if (rec.status === "pendiente") rec.status = "confirmado";
      if (!(await save())) return { conflict: true };
      await removeHold(stores, rec.code);
      return { outcome: "confirmed", pedido: rec };
    }
    return { outcome: ["pending", "in_process", "authorized"].includes(pay.status) ? "pending" : "failed" };
  }

  // No hay pedido vivo para esta referencia
  if (!approved) return { outcome: "ignored" };
  if (valid && found.archived && found.rec.cancelReason === "sin_pago" && amountOk(found.rec)) {
    // Pagó después de que venció la espera: si todavía hay cupo, el pedido vuelve confirmado
    const { cancelReason, canceledAt, ...base } = found.rec;
    const revived = { ...base, status: "confirmado", pago: { ...base.pago, paid: true, pagado: base.pago.adelanto, paidAt: now, paymentId: pid, review: null } };
    const [cfg, products] = await Promise.all([loadConfig(stores), loadProducts(stores)]);
    if (await reviveOrder(stores, cfg, products, found.key, revived)) return { outcome: "revived", pedido: revived };
    // Si no se pudo, puede ser que otro aviso lo reviviera justo antes, o que la cancelación todavía se esté terminando de borrar:
    // se vuelve a mirar el pedido en vez de dar el pago por devuelto
    const ahora = await findOrder(stores, ref.code);
    const resto = await stores.pedidos.get(found.key, { type: "json" });
    if (resto?.status === "cancelado") await stores.pedidos.delete(found.key); // resto de una cancelación ya terminada
    if ((ahora && !ahora.archived) || resto) return { conflict: true };
    await saveOrphan(stores, pay, found.rec, "sin_cupo", now);
    return { outcome: "orphan" };
  }
  await saveOrphan(stores, pay, valid ? found.rec : null, valid ? "pedido_cancelado" : "sin_pedido", now);
  return { outcome: "orphan" };
}
