// Pedidos: tira de días, lista por franja horaria, búsqueda por código y carga manual.
import { addDays, dowOf, isDateKey, parseKey, todayAR } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { DN, MN, emptyState, fechaLarga, h, toast, fill } from "../ui.js";
import { pedidoItem } from "./pedido-item.js";
import { openPedido } from "./pedido-dialog.js";
import { openNuevoPedido } from "./pedido-nuevo.js";

let verCancelados = false;

export async function render(root, ctx) {
  const hoy = todayAR();
  const desde = addDays(hoy, -7);
  const r = await api.pedidos(desde, addDays(hoy, 100), verCancelados);
  const cfg = r.config;
  const dia = isDateKey(ctx.arg) ? ctx.arg : hoy;
  const ir = (d) => { location.hash = "#/pedidos/" + d; };
  const abrir = (o) => openPedido(o, { cfg, onChange: ctx.refresh });

  // Cantidad de pedidos vivos por día (para la tira)
  const porDia = new Map();
  for (const o of r.pedidos) if (o.status !== "cancelado") porDia.set(o.date, (porDia.get(o.date) || 0) + 1);
  const ultimo = [...porDia.keys()].sort().at(-1) || hoy;
  const hasta = [addDays(hoy, Math.max(cfg.daysAhead, 7)), ultimo, dia].sort().at(-1);
  const dias = [];
  for (let k = desde; k <= hasta; k = addDays(k, 1)) dias.push(k);

  const strip = h("div", { class: "daystrip", role: "group", "aria-label": "Días" },
    dias.map((k) => {
      const { d, m } = parseKey(k);
      const n = porDia.get(k) || 0;
      return h("button", { class: "day", type: "button", "aria-pressed": String(k === dia), id: k === dia ? "dia-actual" : null, onclick: () => ir(k) },
        h("small", { text: k === hoy ? "Hoy" : DN[dowOf(k)] }), h("b", { text: String(d) }), h("small", { text: MN[m - 1] }),
        h("span", { class: "n", text: n ? `${n} ped.` : "" }));
    }));

  const delDia = r.pedidos.filter((o) => o.date === dia);
  const franjas = [...new Set(delDia.map((o) => `${o.franja.desde}–${o.franja.hasta}`))].sort();
  const lista = delDia.length
    ? franjas.map((f) => {
        const grupo = delDia.filter((o) => `${o.franja.desde}–${o.franja.hasta}` === f);
        return h("section", {},
          h("h3", { class: "franja-h" }, f + " hs", h("span", { class: "n", text: String(grupo.filter((o) => o.status !== "cancelado").length) })),
          h("ul", { class: "list" }, grupo.map((o) => pedidoItem(o, abrir))));
      })
    : [emptyState(`No hay pedidos para el ${fechaLarga(dia)}.`)];

  const buscar = h("input", { placeholder: "Código (ej: K7M2QX)", maxlength: "8", autocapitalize: "characters", "aria-label": "Buscar por código" });
  const doBuscar = async (e) => {
    e?.preventDefault();
    const code = buscar.value.trim();
    if (!code) return;
    try { const { pedido } = await api.buscar(code); abrir(pedido); } catch (err) { toast(err.message, true); }
  };

  fill(root, 
    h("div", { class: "row-head" }, h("h1", { text: "Pedidos" }),
      h("button", { class: "btn btn--sm", type: "button", text: "+ Nuevo pedido", onclick: () => openNuevoPedido({ cfg, productos: r.productos, date: dia >= hoy ? dia : hoy, onDone: (p) => ir(p.date) }) })),
    h("form", { class: "toolbar", onsubmit: doBuscar },
      h("div", { class: "buscar" }, buscar, h("button", { class: "btn btn--ghost btn--sm", type: "submit", text: "Buscar" })),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: verCancelados, onchange: (e) => { verCancelados = e.target.checked; ctx.refresh(); } }), "Ver cancelados")),
    strip,
    h("div", { class: "row-head" }, h("h2", { text: fechaLarga(dia) }), h("a", { class: "btn btn--ghost btn--sm", href: "#/produccion/" + dia, text: "Ver producción" })),
    ...lista
  );
  // La tira arranca mostrando el día elegido
  requestAnimationFrame(() => document.getElementById("dia-actual")?.scrollIntoView({ inline: "center", block: "nearest" }));
}
