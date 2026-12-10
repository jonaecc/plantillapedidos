// Cobro con Mercado Pago (Checkout Pro): el total del pedido o una seña, según Ajustes.
// Regla de oro: un pago NUNCA se da por bueno por lo que diga un aviso o la URL de retorno. Siempre se consulta
// a la API de Mercado Pago con nuestra clave privada y se compara estado, moneda, monto y referencia.
import { archiveOrder, finishArchive, findOrder, loadConfig, loadProducts, reviveOrder, CODE_RE, TOKEN_RE, tokenOk } from "./data.mjs";
import { makeMp } from "../../core/mp-client.mjs";

export const GRACE_MINUTES = 10; // margen extra antes de liberar un pedido sin pagar (por si el aviso de pago demora)

export { makeMp };

// La referencia une un pago con UN pedido: código + clave secreta del pedido (nadie puede adivinarla).
export const makeRef = (rec) => `${rec.code}.${rec.token}`;
export function parseRef(ref) {
  const [code, token, ...rest] = String(ref || "").split(".");
  return !rest.length && CODE_RE.test(code) && TOKEN_RE.test(token) ? { code, token } : null;
}

const isoAR = (ms) => new Date(ms - 3 * 3600 * 1000).toISOString().replace("Z", "-03:00");

export function buildPreference({ cfg, rec, origin, now = Date.now() }) {
  const ref = makeRef(rec);
  const back = (estado) => `${origin}/?pedido=${encodeURIComponent(ref)}&pago=${estado}`;
  const sena = rec.pago.adelanto < rec.total;
  return {
    items: [{
      id: rec.code,
      title: `${sena ? "Seña · " : ""}Pedido ${rec.code} · ${cfg.salon}`.slice(0, 60),
      quantity: 1,
      unit_price: rec.pago.adelanto,
      currency_id: "ARS",
    }],
    external_reference: ref,
    notification_url: origin + "/api/mp/webhook",
    back_urls: { success: back("ok"), pending: back("pendiente"), failure: back("error") },
    auto_return: "approved",
    expires: true,
    expiration_date_from: isoAR(now),
    expiration_date_to: isoAR(now + cfg.pago.holdMinutes * 60000),
    // Solo medios que se acreditan al instante: un pago en efectivo tardaría más de lo que se guarda el cupo
    payment_methods: { excluded_payment_types: [{ id: "ticket" }, { id: "atm" }] },
  };
}

// ---------- Cupos guardados mientras se paga ----------
export const addHold = (stores, code, until) => stores.limites.setJSON("hold_" + code, { code, until });
export const removeHold = (stores, code) => stores.limites.delete("hold_" + code);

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
      if (rec.status === "cancelado") {
        await finishArchive(stores, found.key, rec); // una cancelación que se cortó a la mitad: se termina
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

// ---------- Pagos que no encajan con ningún pedido (hay que devolverlos desde Mercado Pago) ----------
export async function listOrphans(stores) {
  const { blobs } = await stores.limites.list({ prefix: "orphan_" });
  const rows = await Promise.all(blobs.map((b) => stores.limites.get(b.key, { type: "json" })));
  return rows.filter(Boolean).sort((a, b) => b.at - a.at);
}
export const dismissOrphan = (stores, paymentId) => stores.limites.delete(`orphan_${paymentId}`);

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
  // Pedido marcado como cancelado que todavía no terminó de archivarse: se termina y se vuelve a mirar (el pago cuenta como pago tardío)
  if (found && !found.archived && found.rec.status === "cancelado") {
    await finishArchive(stores, found.key, found.rec);
    return { conflict: true };
  }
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

function saveOrphan(stores, pay, rec, reason, now) {
  return stores.limites.setJSON(`orphan_${pay.id}`, {
    paymentId: String(pay.id),
    amount: Number(pay.transaction_amount),
    ref: String(pay.external_reference),
    code: rec?.code || null,
    name: rec?.name || null,
    phone: rec?.phone || null,
    date: rec?.date || null,
    reason,
    at: now,
  });
}
