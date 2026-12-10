// Cobro con Mercado Pago (Checkout Pro): el total del pedido o una seña, según Ajustes.
// Regla de oro: un pago NUNCA se da por bueno por lo que diga un aviso o la URL de retorno. Siempre se consulta
// a la API de Mercado Pago con nuestra clave privada y se compara estado, moneda, monto y referencia.
import { CODE_RE, TOKEN_RE } from "./data.mjs";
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

// ---------- Pagos que no encajan con ningún pedido (hay que devolverlos desde Mercado Pago) ----------
export async function listOrphans(stores) {
  const { blobs } = await stores.limites.list({ prefix: "orphan_" });
  const rows = await Promise.all(blobs.map((b) => stores.limites.get(b.key, { type: "json" })));
  return rows.filter(Boolean).sort((a, b) => b.at - a.at);
}
export const dismissOrphan = (stores, paymentId) => stores.limites.delete(`orphan_${paymentId}`);

export function saveOrphan(stores, pay, rec, reason, now) {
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
