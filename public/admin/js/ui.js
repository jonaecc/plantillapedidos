// Piezas del panel. Las comunes (h, ventanas, avisos) están en shared/dom.js.
import { STATUS_LABEL, METODO_LABEL, money, saldoDe, itemText } from "../../shared/rules.mjs";
import { h } from "../../shared/dom.js";
export { h, fill, openDialog, toast, fechaCorta, fechaLarga, franjaTxt, icon, copiar, DN, MN } from "../../shared/dom.js";

export const chip = (status) => h("span", { class: "chip chip--" + status, text: STATUS_LABEL[status] || status });

// Estado del cobro de un pedido, en una etiqueta
export function pagoChip(o) {
  const p = o.pago;
  if (o.archived || o.status === "cancelado") return null;
  if (p.review) return h("span", { class: "chip chip--rev", text: "Revisar pago" });
  if (o.status === "pendiente" && !p.paid) return h("span", { class: "chip chip--espera", text: p.metodo === "mercadopago" ? "Esperando pago MP" : "Falta transferencia" });
  const saldo = saldoDe(o);
  if (saldo <= 0) return h("span", { class: "chip chip--pagado", text: "Pagado" });
  return h("span", { class: "chip chip--cobrar", text: "Cobrar " + money(saldo) });
}

export const metodoTxt = (m) => METODO_LABEL[m] || m;
export const itemsTxt = (o) => o.items.map(itemText).join(", ");

export function emptyState(text, action) {
  return h("div", { class: "empty" }, h("p", { text }), action);
}
export const tile = (valor, etiqueta, nota, alerta) =>
  h("div", { class: "tile" + (alerta ? " tile--alert" : "") }, h("b", { text: valor }), h("span", { text: etiqueta }), nota ? h("small", { text: nota }) : null);

export const pctText = (n) => (n == null ? "—" : n + "%");
