// Cargar un pedido a mano (lo que entra por WhatsApp, teléfono o en el local).
import { dowOf, isDateKey, kmTxt, money, shippingCost, todayAR, tramoPara, unitPrice } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { franjaTxt, h, openDialog, toast, fill } from "../ui.js";

export function openNuevoPedido({ cfg, productos, date = todayAR(), onDone }) {
  const activos = productos.filter((p) => p.activo);
  const porBarrio = cfg.envio.metodo === "barrios"; // el envío se cobra por barrio (si no, por distancia)
  const d = { modo: cfg.retiro.enabled ? "retiro" : "envio", date, franja: "", km: "", barrio: "", piso: "", direccion: "", name: "", phone: "", nota: "", metodo: "efectivo", pagado: "nada", items: [] };

  openDialog("Nuevo pedido", (close) => {
    const root = h("div", { class: "dlg-inner" });
    const err = h("p", { class: "err", role: "alert" });
    const total = h("b");
    const itemsBox = h("div", { class: "np-items" });
    const franjaSel = h("select", { onchange: (e) => (d.franja = e.target.value) });
    const zonaBox = h("div");

    const calcular = () => {
      const sub = d.items.reduce((s, it) => {
        const p = activos.find((x) => x.id === it.pid);
        const chosen = p.opciones.map((g) => g.choices.find((c) => c.n === it.sel[g.n])).filter(Boolean);
        return s + unitPrice(p, chosen) * it.qty;
      }, 0);
      const km = Number(d.km);
      const t = !porBarrio && d.modo === "envio" && d.km !== "" && km > 0 ? tramoPara(cfg.envio, km) : null;
      const bar = porBarrio && d.modo === "envio" ? cfg.envio.barrios.find((x) => x.id === d.barrio) : null;
      const z = bar ? { precio: bar.precio, gratisDesde: cfg.envio.gratisDesde } : t ? { precio: t.precio, gratisDesde: cfg.envio.gratisDesde } : null;
      total.textContent = money(sub + shippingCost(z, sub));
    };
    const llenarFranjas = () => {
      const fs = isDateKey(d.date) ? cfg.franjas.filter((f) => (!f.dias.length || f.dias.includes(dowOf(d.date))) && (f.tipo === "ambos" || f.tipo === d.modo)) : [];
      if (!fs.some((f) => f.id === d.franja)) d.franja = fs[0]?.id || "";
      fill(franjaSel, ...(fs.length ? fs.map((f) => h("option", { value: f.id, text: franjaTxt(f), selected: f.id === d.franja })) : [h("option", { value: "", text: "Sin horarios ese día" })]));
    };
    const kmInfo = h("p", { class: "mini" });
    const pintarZona = () => {
      const km = Number(d.km);
      const t = d.km !== "" && km > 0 ? tramoPara(cfg.envio, km) : null;
      kmInfo.textContent = d.km === "" ? "Calculá la distancia con la dirección, o escribila vos en km."
        : t ? `Envío: ${t.precio ? money(t.precio) : "gratis"} (tramo hasta ${kmTxt(t.km)}).` : `Queda más lejos de lo que cubren los tramos (hasta ${kmTxt(cfg.envio.tramos.at(-1)?.km || 0)}).`;
      calcular();
    };
    const kmInput = h("input", { type: "number", step: "0.1", min: "0", inputmode: "decimal", value: d.km, oninput: (e) => { d.km = e.target.value; pintarZona(); } });
    const btnCalc = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Calcular distancia", onclick: async (e) => {
      e.target.disabled = true;
      try {
        const r = await api.envioCalcular(d.direccion);
        d.km = String(r.km);
        kmInput.value = d.km;
        pintarZona();
        toast(r.aprox ? "Ubicamos la calle pero no el número exacto, la distancia es aproximada: " + r.label : "Ubicamos: " + r.label, r.aprox);
      } catch (x) { toast(x.message, true); }
      e.target.disabled = false;
    } });
    const campoPiso = () => h("label", { class: "field" }, h("span", { text: "Piso / depto (si corresponde)" }), h("input", { maxlength: "40", value: d.piso, placeholder: "Ej: Piso 3, depto B", oninput: (e) => (d.piso = e.target.value) }));
    const pintarZonaBox = () => {
      if (d.modo === "envio" && porBarrio) {
        // Envío por barrio: primero el barrio (define el precio) y después la dirección
        fill(zonaBox, h("div", {},
          h("label", { class: "field" }, h("span", { text: "Barrio" }),
            h("select", { onchange: (e) => { d.barrio = e.target.value; calcular(); } },
              h("option", { value: "", text: "Elegí el barrio…", selected: !d.barrio }),
              cfg.envio.barrios.map((b) => h("option", { value: b.id, text: `${b.n} · ${b.precio ? money(b.precio) : "gratis"}`, selected: b.id === d.barrio })))),
          h("div", { class: "form-grid two" },
            h("label", { class: "field" }, h("span", { text: "Dirección (calle y número)" }), h("input", { maxlength: "120", value: d.direccion, placeholder: "Calle y número", oninput: (e) => (d.direccion = e.target.value) })),
            campoPiso())));
        calcular();
        return;
      }
      fill(zonaBox, d.modo !== "envio" ? "" : h("div", {},
        h("div", { class: "form-grid two" },
          h("label", { class: "field" }, h("span", { text: "Dirección" }), h("input", { maxlength: "120", value: d.direccion, placeholder: "Calle, número y localidad", oninput: (e) => (d.direccion = e.target.value) })),
          h("label", { class: "field" }, h("span", { text: "Distancia (km)" }), kmInput)),
        campoPiso(),
        h("div", { class: "btn-row" }, btnCalc), kmInfo));
      pintarZona();
    };
    const pintarItems = () => {
      fill(itemsBox, ...d.items.map((it, idx) => {
        const p = activos.find((x) => x.id === it.pid);
        return h("div", { class: "np-item" },
          h("b", { text: p.n }),
          h("span", { class: "qty" },
            h("input", { type: "number", min: "1", max: String(p.maxPorPedido), value: it.qty, "aria-label": "Cantidad", oninput: (e) => { it.qty = Math.max(1, Number(e.target.value) || 1); calcular(); } }),
            h("button", { class: "btn btn--ghost btn--sm", type: "button", "aria-label": "Quitar " + p.n, text: "×", onclick: () => { d.items.splice(idx, 1); pintarItems(); } })),
          p.opciones.length || p.mensaje ? h("div", { class: "opts" },
            p.opciones.map((g) => h("select", { "aria-label": g.n, onchange: (e) => { if (e.target.value) it.sel[g.n] = e.target.value; else delete it.sel[g.n]; calcular(); } },
              h("option", { value: "", text: g.n + (g.req ? "…" : " (opcional)") }),
              g.choices.map((c) => h("option", { value: c.n, selected: it.sel[g.n] === c.n, text: c.n + (c.d ? ` (${c.d > 0 ? "+" : "−"}${money(Math.abs(c.d))})` : "") })))),
            p.mensaje ? h("input", { maxlength: "80", placeholder: p.mensajeLabel, value: it.mensaje, oninput: (e) => (it.mensaje = e.target.value) }) : null) : null);
      }));
      calcular();
    };

    const agregar = h("select", { "aria-label": "Agregar producto", onchange: (e) => {
      const p = activos.find((x) => x.id === e.target.value);
      if (p) {
        const sel = {};
        for (const g of p.opciones) if (g.req && g.choices.length === 1) sel[g.n] = g.choices[0].n;
        d.items.push({ pid: p.id, qty: 1, sel, mensaje: "" });
        pintarItems();
      }
      e.target.value = "";
    } }, h("option", { value: "", text: "+ Agregar producto…" }), activos.map((p) => h("option", { value: p.id, text: `${p.n} · ${money(p.price)}` })));

    const enviar = async (forzar = false) => {
      err.textContent = "";
      const body = {
        ...d, forzar,
        items: d.items.map((it) => ({ pid: it.pid, qty: it.qty, mensaje: it.mensaje, opts: Object.entries(it.sel).map(([g, c]) => ({ g, c })) })),
      };
      try {
        const r = await api.pedidoNuevo(body);
        toast(`Pedido #${r.pedido.code} cargado`);
        close();
        onDone?.(r.pedido);
      } catch (e) {
        if (e.data?.puedeForzar && !forzar && confirm(e.message + "\n\n¿Querés cargarlo igual (supera el cupo)?")) return enviar(true);
        err.textContent = e.message;
      }
    };
    const guardar = h("button", { class: "btn btn--block", type: "button", text: "Guardar pedido", onclick: async () => { guardar.disabled = true; await enviar(); guardar.disabled = false; } });

    llenarFranjas();
    pintarZonaBox();
    pintarItems();
    const modos = [cfg.retiro.enabled && "retiro", cfg.envio.enabled && "envio"].filter(Boolean);
    root.append(
      h("div", { class: "form-grid two" },
        modos.length > 1 ? h("label", { class: "field" }, h("span", { text: "Entrega" }), h("select", { onchange: (e) => { d.modo = e.target.value; llenarFranjas(); pintarZonaBox(); calcular(); } },
          modos.map((m) => h("option", { value: m, text: m === "retiro" ? "Retira en el local" : "Envío", selected: d.modo === m })))) : null,
        h("label", { class: "field" }, h("span", { text: "Día" }), h("input", { type: "date", min: todayAR(), value: d.date, onchange: (e) => { d.date = e.target.value; llenarFranjas(); } })),
        h("label", { class: "field" }, h("span", { text: "Horario" }), franjaSel)),
      zonaBox,
      h("div", { class: "form-grid two" },
        h("label", { class: "field" }, h("span", { text: "Nombre" }), h("input", { maxlength: "60", autocomplete: "off", oninput: (e) => (d.name = e.target.value) })),
        h("label", { class: "field" }, h("span", { text: "WhatsApp" }), h("input", { maxlength: "20", inputmode: "tel", autocomplete: "off", oninput: (e) => (d.phone = e.target.value) }))),
      h("h3", { text: "Productos" }), itemsBox, agregar,
      h("div", { class: "form-grid two" },
        h("label", { class: "field" }, h("span", { text: "Cómo paga" }), h("select", { onchange: (e) => (d.metodo = e.target.value) },
          h("option", { value: "efectivo", text: "Al retirar / recibir" }), h("option", { value: "transferencia", text: "Transferencia" }), h("option", { value: "mercadopago", text: "Mercado Pago (link aparte)" }))),
        h("label", { class: "field" }, h("span", { text: "¿Ya pagó?" }), h("select", { onchange: (e) => (d.pagado = e.target.value) },
          h("option", { value: "nada", text: "Todavía no" }), h("option", { value: "total", text: "Sí, todo" })))),
      h("label", { class: "field" }, h("span", { text: "Nota (opcional)" }), h("input", { maxlength: "300", oninput: (e) => (d.nota = e.target.value) })),
      h("p", { class: "sub" }, "Total: ", total),
      err, guardar);
    return root;
  });
}
