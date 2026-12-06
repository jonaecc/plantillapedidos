import { h, icon, chip, pagoChip, itemsTxt } from "../ui.js";

const IC_MOTO = "M5 17a2 2 0 104 0 2 2 0 10-4 0M15 17a2 2 0 104 0 2 2 0 10-4 0M7 17h8l2-6h-5l-2 3H6M14 6h3l2 5";
const IC_LOCAL = "M4 10l1-5h14l1 5M4 10v10h16V10M4 10h16M9 20v-5h6v5";

// Fila de un pedido en las listas (toca para abrir)
export function pedidoItem(o, onOpen, { fecha = "" } = {}) {
  return h("li", {}, h("button", { class: "item ped" + (o.status === "cancelado" ? " ped--cancelado" : ""), type: "button", onclick: () => onOpen(o) },
    h("span", { class: "cod", text: o.code }),
    h("span", { class: "quien" },
      h("b", { text: o.name }),
      h("small", { class: "items", text: itemsTxt(o) }),
      h("span", { class: "modo-ic" }, icon(o.modo === "envio" ? IC_MOTO : IC_LOCAL), (fecha ? fecha + " · " : "") + (o.modo === "envio" ? `Envío · ${o.zona?.n || ""}` : "Retira") + ` · ${o.franja.desde}–${o.franja.hasta}`)),
    h("span", { class: "der" }, chip(o.status), pagoChip(o))));
}
