// Clientes: armado con los pedidos del último año, agrupado por número de WhatsApp.
import { STATUS_LABEL, money } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { h, emptyState, fechaCorta, fechaLarga, openDialog, toast, chip, fill } from "../ui.js";
import { mensajes, waUrl } from "../messages.js";

let filtro = "todos";
let busqueda = "";

export async function render(root) {
  const [{ clientes }, { config: cfg }] = await Promise.all([api.clientes(), api.getConfig()]);
  const lista = h("ul", { class: "list" });
  const dibujar = () => {
    const q = busqueda.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    const filas = clientes.filter((c) =>
      (filtro === "todos" || (filtro === "volver" && c.recontact) || (filtro === "frecuentes" && c.pedidos >= 3)) &&
      (!q || c.name.toLowerCase().includes(q) || (qd && c.phone.replace(/\D/g, "").includes(qd))));
    fill(lista, ...(filas.length
      ? filas.map((c) => h("li", {}, h("button", { class: "item", type: "button", onclick: () => ficha(c, cfg) },
          h("span", { class: "hora", text: (c.name[0] || "").toUpperCase() }),
          h("span", { class: "quien" }, h("b", { text: c.name }),
            h("small", { text: c.upcoming ? `Próximo pedido: ${fechaCorta(c.upcoming.date)}` : c.last ? `Último: ${fechaCorta(c.last.date)}` : "Sin pedidos entregados todavía" })),
          h("span", { class: "der" },
            c.recontact ? h("span", { class: "chip chip--pendiente", text: "Escribirle" }) : null,
            c.noRetiro ? h("span", { class: "chip chip--no_retiro", text: c.noRetiro + " sin retirar" }) : null,
            h("span", { class: "chip chip--cobrar", text: `${c.pedidos} ped. · ${money(c.gastado)}` })))))
      : [h("li", {}, emptyState(clientes.length ? "No hay clientes con ese filtro." : "Cuando lleguen los primeros pedidos, tus clientes aparecen acá."))]));
  };
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Filtro" });
  const pintarSeg = () => fill(seg, ...[["todos", "Todos"], ["frecuentes", "Frecuentes"], ["volver", "Para escribirles"]].map(([k, t]) =>
    h("button", { type: "button", "aria-pressed": String(filtro === k), text: t, onclick: () => { filtro = k; pintarSeg(); dibujar(); } })));
  pintarSeg();
  dibujar();
  fill(root, 
    h("h1", { text: "Clientes" }),
    h("p", { class: "lead", text: "Historial del último año. «Para escribirles» son quienes hace más de 45 días que no piden." }),
    h("div", { class: "form-grid" },
      h("input", { type: "search", placeholder: "Buscar por nombre o teléfono", "aria-label": "Buscar cliente", value: busqueda, oninput: (e) => { busqueda = e.target.value; dibujar(); } }), seg),
    h("div", { class: "section" }, lista));
}

function ficha(c, cfg) {
  openDialog(c.name, () => {
    const notas = h("textarea", { maxlength: "500", placeholder: "Gustos, alergias, cómo prefiere pagar…", value: c.notes || "" });
    const href = waUrl(c.phone, c.recontact ? mensajes.volver(c, cfg.salon) : `¡Hola ${c.name.split(" ")[0]}! `);
    return h("div", { class: "dlg-inner" },
      h("dl", { class: "facts" },
        h("dt", { text: "WhatsApp" }), h("dd", { text: c.phone }),
        c.direccion ? [h("dt", { text: "Dirección" }), h("dd", { text: c.direccion })] : null,
        h("dt", { text: "Pedidos entregados" }), h("dd", { text: `${c.pedidos} · ${money(c.gastado)}` }),
        h("dt", { text: "Sin retirar" }), h("dd", { text: String(c.noRetiro) }),
        c.upcoming ? [h("dt", { text: "Próximo" }), h("dd", { text: `${fechaLarga(c.upcoming.date)} · #${c.upcoming.code}` })] : null),
      href ? h("a", { class: "btn btn--wa", href, target: "_blank", rel: "noopener noreferrer", text: c.recontact ? "Invitarle a pedir de nuevo" : "Escribirle por WhatsApp" }) : null,
      h("section", {}, h("h3", { text: "Notas" }), h("label", { class: "field" }, h("span", { class: "vh", text: "Notas del cliente" }), notas),
        h("div", { class: "btn-row" }, h("button", { class: "btn btn--sm", type: "button", text: "Guardar nota", onclick: async () => {
          try { await api.nota(c.key, notas.value); c.notes = notas.value; toast("Nota guardada"); } catch (e) { toast(e.message, true); }
        } }))),
      h("section", {}, h("h3", { text: "Historial" }),
        h("ul", { class: "list" }, c.history.map((x) => h("li", {}, h("div", { class: "item" },
          h("span", { class: "quien" }, h("b", { text: `${fechaCorta(x.date)} · #${x.code}` }), h("small", { text: x.items })),
          h("span", { class: "der" }, chip(x.status), h("small", { text: money(x.total) }))))))));
  });
}
