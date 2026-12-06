// Producción: cuánto hay que preparar de cada cosa en un día, dedicatorias y recorrido de envíos. Se puede imprimir.
import { addDays, dowOf, isDateKey, money, parseKey, produccion, saldoDe, todayAR } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { DN, MN, emptyState, fechaLarga, h, tile, fill } from "../ui.js";
import { waUrl } from "../messages.js";

export async function render(root, ctx) {
  const hoy = todayAR();
  const dia = isDateKey(ctx.arg) ? ctx.arg : hoy;
  const r = await api.pedidos(dia, dia);
  const vivos = r.pedidos.filter((o) => !o.archived && o.status !== "cancelado");
  const p = produccion(vivos);
  const ir = (d) => { location.hash = "#/produccion/" + d; };

  const strip = h("div", { class: "daystrip no-print", role: "group", "aria-label": "Días" },
    Array.from({ length: 10 }, (_, i) => addDays(hoy, i - 1)).map((k) => {
      const { d, m } = parseKey(k);
      return h("button", { class: "day", type: "button", "aria-pressed": String(k === dia), onclick: () => ir(k) },
        h("small", { text: k === hoy ? "Hoy" : DN[dowOf(k)] }), h("b", { text: String(d) }), h("small", { text: MN[m - 1] }));
    }));

  const tabla = p.productos.length
    ? h("table", { class: "prod-tabla" },
        h("thead", {}, h("tr", {}, h("th", { text: "Cant." }), h("th", { text: "Producto" }))),
        h("tbody", {}, p.productos.map((x) => h("tr", {},
          h("td", { class: "num", text: String(x.qty) }),
          h("td", {}, h("b", { text: x.n }),
            x.sinPagar ? h("small", { text: `${x.sinPagar} de pedidos que todavía no pagaron` }) : null,
            x.variantes.length ? h("div", { class: "vars" }, x.variantes.map((v) => h("span", { text: `${v.qty} × ${v.txt}` }))) : null)))))
    : emptyState("No hay nada para preparar este día.");

  const dedicatorias = p.productos.flatMap((x) => x.mensajes.map((m) => ({ ...m, n: x.n })));
  const envios = vivos.filter((o) => o.modo === "envio").sort((a, b) => (a.franja.desde + (a.zona?.n || "")).localeCompare(b.franja.desde + (b.zona?.n || "")));
  const retiros = vivos.filter((o) => o.modo !== "envio");

  fill(root, 
    h("div", { class: "row-head" }, h("h1", { text: "Producción" }),
      h("button", { class: "btn btn--ghost btn--sm no-print", type: "button", text: "Imprimir", onclick: () => window.print() })),
    strip,
    h("h2", { class: "solo-print", text: fechaLarga(dia) }),
    h("p", { class: "lead", text: fechaLarga(dia) + (p.sinPagar ? ` · ${p.sinPagar} pedido${p.sinPagar === 1 ? "" : "s"} todavía sin pagar (incluidos)` : "") }),
    h("div", { class: "tiles" },
      tile(String(p.pedidos), "pedidos"),
      tile(String(retiros.length), "para retirar"),
      tile(String(envios.length), "para enviar"),
      tile(money(vivos.reduce((s, o) => s + saldoDe(o), 0)), "a cobrar ese día")),
    h("section", { class: "card" }, h("h2", { text: "Para preparar" }), tabla),
    dedicatorias.length ? h("section", { class: "card" }, h("h2", { text: "Mensajes y dedicatorias" }),
      h("ul", { class: "dedic" }, dedicatorias.map((m) => h("li", {}, h("b", { text: `“${m.texto}”` }), h("small", { class: "mini", text: ` · ${m.qty}× ${m.n}${m.variante ? " (" + m.variante + ")" : ""} · #${m.code} ${m.name}` }))))) : null,
    p.franjas.length ? h("section", { class: "card" }, h("h2", { text: "Por horario" }),
      h("ul", { class: "bars" }, p.franjas.map((f) => h("li", {}, h("span", { class: "lbl", text: f.franja + " hs" }), h("span", { class: "mini", text: [f.retiro && `${f.retiro} retiro${f.retiro === 1 ? "" : "s"}`, f.envio && `${f.envio} envío${f.envio === 1 ? "" : "s"}`].filter(Boolean).join(" · ") }), h("span", { class: "val", text: String(f.retiro + f.envio) }))))) : null,
    envios.length ? h("section", { class: "card" }, h("h2", { text: "Envíos" }),
      h("ul", { class: "list" }, envios.map((o) => h("li", {}, h("div", { class: "item ped" },
        h("span", { class: "cod", text: o.code }),
        h("span", { class: "quien" }, h("b", { text: `${o.direccion}` }), h("small", { text: `${o.zona?.n || ""} · ${o.franja.desde}–${o.franja.hasta} · ${o.name} · ${o.phone}` }),
          saldoDe(o) ? h("small", { text: "Cobrar " + money(saldoDe(o)) }) : h("small", { text: "Pagado" })),
        waUrl(o.phone, "") ? h("a", { class: "btn btn--wa btn--sm no-print", href: waUrl(o.phone, `¡Hola ${o.name.split(" ")[0]}! Ya salimos con tu pedido #${o.code}.`), target: "_blank", rel: "noopener noreferrer", text: "WhatsApp" }) : null))))) : null,
    retiros.length ? h("section", { class: "card" }, h("h2", { text: "Retiros" }),
      h("ul", { class: "list" }, retiros.map((o) => h("li", {}, h("div", { class: "item ped" },
        h("span", { class: "cod", text: o.code }),
        h("span", { class: "quien" }, h("b", { text: o.name }), h("small", { text: `${o.franja.desde}–${o.franja.hasta} · ${o.items.map((i) => `${i.qty}× ${i.n}`).join(", ")}` })),
        h("span", { class: "der" }, h("small", { text: saldoDe(o) ? "Cobrar " + money(saldoDe(o)) : "Pagado" }))))))) : null
  );
}
