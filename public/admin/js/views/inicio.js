// Inicio: lo urgente primero (pagos por revisar, pedidos de hoy y de mañana) y cómo viene el negocio.
import { TIPO_PEDIDO, modosSinPago, money, saldoDe } from "../../../shared/rules.mjs";
import { WHATSAPP_DE_EJEMPLO } from "../../../shared/negocio.mjs";
import { api } from "../api.js";
import { DN, emptyState, fechaLarga, h, pctText, tile, toast, fill } from "../ui.js";
import { mensajes, waUrl } from "../messages.js";
import { pedidoItem } from "./pedido-item.js";
import { openPedido } from "./pedido-dialog.js";

const MOTIVO = {
  sin_cupo: "el pedido había vencido y ya no quedaba cupo",
  pedido_cancelado: "el pedido estaba cancelado",
  pago_doble: "el pedido ya estaba pagado (pagó dos veces)",
  sin_pedido: "no encontramos el pedido",
};

export async function render(root, ctx) {
  const [r, { config: cfg, mp }] = await Promise.all([api.resumen(), api.getConfig()]);
  const reload = () => ctx.refresh();
  const abrir = (o) => openPedido(o, { cfg, onChange: reload });
  const hora = new Date().getHours();
  const saludo = hora < 12 ? "Buen día" : hora < 20 ? "Buenas tardes" : "Buenas noches";

  const hoyVivos = r.pedidosHoy.filter((o) => o.status !== "entregado");
  const aCobrarHoy = r.pedidosHoy.reduce((s, o) => s + (o.status === "entregado" ? 0 : saldoDe(o)), 0);
  const m = r.metricas;

  const avisos = [];
  if (cfg.waNumber === WHATSAPP_DE_EJEMPLO) {
    avisos.push(h("div", { class: "card", role: "alert" }, h("h2", { text: "Falta cargar tu WhatsApp" }),
      h("p", { class: "lead", text: "Todavía figura el número de ejemplo. Cargalo en Ajustes antes de compartir el link de tu tienda." }),
      h("a", { href: "#/ajustes", class: "btn btn--sm", text: "Ir a Ajustes" })));
  }
  // Mercado Pago activado pero desconectado puede dejar a un tipo de pedido sin ninguna forma de pago
  const sinPago = modosSinPago(cfg, !!mp?.configured);
  if (sinPago.length) {
    avisos.push(h("div", { class: "card", role: "alert" }, h("h2", { text: "Tus clientes no pueden pagar" }),
      h("p", { class: "lead", text: `No hay ninguna forma de pago disponible en ${sinPago.map((m) => TIPO_PEDIDO[m]).join(" ni en ")}${cfg.pago.mp.enabled && !mp?.configured ? ": Mercado Pago está activado pero no está conectado" : ""}. Esos pedidos no se pueden terminar desde la web hasta que lo resuelvas.` }),
      h("a", { href: "#/ajustes", class: "btn btn--sm", text: "Revisar los cobros" })));
  }
  if (!r.abierto) {
    avisos.push(h("div", { class: "alert", role: "status" }, h("b", { text: "La tienda está cerrada: no entran pedidos por la web." }), h("p", {}, h("a", { href: "#/ajustes", text: "Abrirla desde Ajustes" }))));
  }
  if (r.pagosSinPedido.length) {
    avisos.push(h("section", { class: "card", role: "alert" }, h("h2", { text: "Pagos para devolver" }),
      h("p", { class: "lead", text: "Mercado Pago cobró estos pagos pero no se pudieron aplicar a un pedido. Devolvé el dinero desde tu cuenta de Mercado Pago y después descartá el aviso." }),
      h("ul", { class: "list" }, r.pagosSinPedido.map((p) => {
        const descartar = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Ya lo devolví", onclick: async () => {
          descartar.disabled = true;
          try { await api.descartarPago(p.paymentId); toast("Aviso descartado"); reload(); } catch (e) { toast(e.message, true); descartar.disabled = false; }
        } });
        const wa = p.phone ? waUrl(p.phone, mensajes.pagoHuerfano(p, cfg.salon)) : null;
        return h("li", {}, h("div", { class: "item" },
          h("span", { class: "quien" }, h("b", { text: `${money(p.amount)}${p.name ? " · " + p.name : ""}` }),
            h("small", { text: `Operación ${p.paymentId}${p.code ? " · pedido #" + p.code : ""} · ${MOTIVO[p.reason] || MOTIVO.sin_pedido}` })),
          h("span", { class: "der" }, wa ? h("a", { class: "btn btn--wa btn--sm", href: wa, target: "_blank", rel: "noopener noreferrer", text: "Avisar" }) : null, descartar)));
      }))));
  }
  if (r.pagosPendientes.length) {
    avisos.push(h("section", { class: "section" },
      h("div", { class: "row-head" }, h("h2", { text: "Pagos por confirmar" })),
      h("p", { class: "lead", text: "Revisá tu cuenta: cuando te llegue la transferencia, abrí el pedido y tocá «Recibí la transferencia»." }),
      h("ul", { class: "list" }, r.pagosPendientes.map((o) => pedidoItem(o, abrir, { fecha: fechaLarga(o.date) })))));
  }
  if (r.sinCerrar.length) {
    avisos.push(h("section", { class: "section" },
      h("h2", { text: "Pedidos de días anteriores sin cerrar" }),
      h("p", { class: "lead", text: "Marcalos como entregados o no retirados para que tus números den bien." }),
      h("ul", { class: "list" }, r.sinCerrar.slice(0, 10).map((o) => pedidoItem(o, abrir, { fecha: fechaLarga(o.date) })))));
  }

  const tiles = h("div", { class: "tiles" },
    tile(String(hoyVivos.length), "para entregar hoy", r.pedidosHoy.length - hoyVivos.length ? `${r.pedidosHoy.length - hoyVivos.length} ya entregados` : null, hoyVivos.length > 0),
    tile(money(aCobrarHoy), "a cobrar hoy", "de los pedidos de hoy"),
    tile(String(r.pedidosManana.length), "para mañana", `${r.proximos7} en los próximos 7 días`),
    tile(String(r.pagosPendientes.length), "pagos por confirmar", "transferencias", r.pagosPendientes.length > 0));

  const hoy = h("section", { class: "section" },
    h("div", { class: "row-head" }, h("h2", { text: "Hoy · " + fechaLarga(r.hoy) }),
      h("a", { href: "#/produccion/" + r.hoy, class: "btn btn--ghost btn--sm", text: "Producción" })),
    r.pedidosHoy.length ? h("ul", { class: "list" }, r.pedidosHoy.map((o) => pedidoItem(o, abrir))) : emptyState("No hay pedidos para hoy."));

  // Mañana: un toque abre WhatsApp con el recordatorio armado
  const manana = r.pedidosManana.length
    ? h("section", { class: "section" },
        h("div", { class: "row-head" }, h("h2", { text: "Mañana · " + fechaLarga(r.manana) }), h("a", { href: "#/produccion/" + r.manana, class: "btn btn--ghost btn--sm", text: "Qué preparar" })),
        h("ul", { class: "list" }, r.pedidosManana.map((o) => {
          const href = waUrl(o.phone, mensajes.recordatorio(o, cfg));
          const ya = !!o.avisos?.recordatorio;
          const estado = h("small", { text: ya ? "Recordatorio enviado" : `${o.franja.desde}–${o.franja.hasta} · ${o.modo === "envio" ? "envío" : "retira"}` });
          return h("li", {}, h("div", { class: "item ped" },
            h("span", { class: "cod", text: o.code }),
            h("button", { class: "quien linkbtn", type: "button", onclick: () => abrir(o) }, h("b", { text: o.name }), estado),
            href ? h("a", { class: "btn btn--wa btn--sm", href, target: "_blank", rel: "noopener noreferrer", text: ya ? "Recordar otra vez" : "Recordar",
              onclick: () => { api.pedido(o.code, "avisado", { tipo: "recordatorio" }).then(() => (estado.textContent = "Recordatorio enviado")).catch(() => {}); } }) : null));
        })))
    : null;

  // Cómo viene el negocio
  const numeros = h("section", { class: "section" });
  const pintarNumeros = (mm) => {
    const max = Math.max(1, ...mm.top.map((t) => t.qty));
    const maxDia = Math.max(1, ...mm.porDia);
    const seg = h("div", { class: "seg", role: "group", "aria-label": "Período" }, [7, 30, 90].map((d) =>
      h("button", { type: "button", "aria-pressed": String(mm.dias === d), text: d + " días", onclick: async () => {
        try { pintarNumeros((await api.metricas(d)).metricas); } catch (e) { toast(e.message, true); }
      } })));
    const barras = (rows) => h("ul", { class: "bars" }, rows.map(([lbl, val, w, txt]) => {
      const bar = h("span");
      bar.style.setProperty("--w", w + "%");
      return h("li", {}, h("span", { class: "lbl", text: lbl }), h("span", { class: "bar" }, bar), h("span", { class: "val", text: txt ?? String(val) }));
    }));
    fill(numeros, 
      h("div", { class: "row-head" }, h("h2", { text: "Cómo te fue" }), seg),
      h("div", { class: "tiles" },
        tile(money(mm.ventas), "vendido", `${mm.pedidos} pedidos`),
        tile(money(mm.ticket), "ticket promedio"),
        tile(String(mm.clientes.nuevos), "clientes nuevos", `${mm.clientes.recurrentes} volvieron`),
        tile(pctText(mm.tasaNoRetiro), "no retiraron", `${mm.sinPago} vencieron sin pagar`, (mm.tasaNoRetiro || 0) >= 10)),
      h("div", { class: "cols" },
        h("section", { class: "card" }, h("h2", { text: "Lo más pedido" }),
          mm.top.length ? barras(mm.top.map((t) => [t.n, t.qty, Math.round((t.qty / max) * 100), `${t.qty}`])) : h("p", { class: "lead", text: "Todavía no hay ventas en este período." })),
        h("section", { class: "card" }, h("h2", { text: "Pedidos por día de la semana" }),
          barras([1, 2, 3, 4, 5, 6, 0].map((d) => [DN[d], mm.porDia[d], Math.round((mm.porDia[d] / maxDia) * 100)])))));
  };
  pintarNumeros(m);

  fill(root, 
    h("h1", { text: saludo }),
    h("p", { class: "lead", text: `Esto es lo que pasa hoy en ${r.salon}.` }),
    ...avisos, tiles, hoy, manana, numeros
  );
}
