// Ventana de un pedido: todo lo que se puede hacer con él, en un solo lugar.
import { METODO_LABEL, STATUS_LABEL, dowOf, isDateKey, money, saldoDe, todayAR, addDays } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { chip, fechaLarga, franjaTxt, h, openDialog, pagoChip, toast, fill } from "../ui.js";
import { mensajes, waUrl } from "../messages.js";

const hora = (ms) => new Date(ms).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function openPedido(o, { cfg, onChange }) {
  let cur = o;
  const hoy = todayAR();
  openDialog(`#${o.code} · ${o.name}`, (close) => {
    const root = h("div", { class: "dlg-inner" });
    const listo = (msg, nuevo) => { if (msg) toast(msg); if (nuevo) { cur = nuevo; pintar(); } onChange?.(); };
    const accion = async (btn, action, extra, msg) => {
      btn.disabled = true;
      try {
        const r = await api.pedido(cur.code, action, extra);
        listo(msg, r.pedido);
        return r;
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false;
        return null;
      }
    };
    const waBtn = (texto, url, tipo, cls = "btn btn--wa btn--sm") => {
      if (!url) return null;
      const hecho = tipo && cur.avisos?.[tipo];
      return h("a", {
        class: cls, href: url, target: "_blank", rel: "noopener noreferrer",
        onclick: () => { if (tipo) api.pedido(cur.code, "avisado", { tipo }).then((r) => { cur = r.pedido; pintar(); onChange?.(); }).catch(() => {}); },
      }, texto, hecho ? h("span", { class: "done-mark", text: " ✓" }) : null);
    };

    const pintar = () => {
      const p = cur.pago;
      const saldo = saldoDe(cur);
      const activo = !cur.archived && cur.status !== "cancelado";
      const llego = cur.date <= hoy;

      // ---------- Datos ----------
      const datos = h("dl", { class: "facts" },
        h("dt", { text: cur.modo === "envio" ? "Envío" : "Retiro" }), h("dd", { text: `${fechaLarga(cur.date)}, ${franjaTxt(cur.franja)}` }),
        cur.modo === "envio" ? [h("dt", { text: "Dirección" }), h("dd", { text: `${cur.direccion} (${cur.zona?.n || "sin zona"})` })] : null,
        h("dt", { text: "WhatsApp" }), h("dd", { text: cur.phone }),
        h("dt", { text: "Pago" }), h("dd", { text: `${METODO_LABEL[p.metodo] || p.metodo}${p.adelanto && p.adelanto < cur.total ? " · seña " + money(p.adelanto) : ""}` }),
        h("dt", { text: "Hecho" }), h("dd", { text: `${hora(cur.created)} · ${cur.source === "manual" ? "cargado en el panel" : "por la web"}` }),
        cur.movedFrom ? [h("dt", { text: "Antes era" }), h("dd", { text: `${fechaLarga(cur.movedFrom.date)}, ${franjaTxt(cur.movedFrom.franja)}` })] : null,
        cur.nota ? [h("dt", { text: "Nota del cliente" }), h("dd", { class: "msg", text: cur.nota })] : null);

      const items = h("ul", { class: "items-dlg" }, cur.items.map((i) => h("li", {},
        h("span", {}, h("b", { text: `${i.qty}× ${i.n}` }),
          i.opts?.length ? h("small", { text: i.opts.map((x) => `${x.g}: ${x.c}`).join(" · ") }) : null,
          i.mensaje ? h("small", { class: "msg", text: `Mensaje: “${i.mensaje}”` }) : null),
        h("span", { text: money(i.subtotal) }))));

      const totales = h("div", { class: "pago-box" },
        cur.envio ? h("div", { class: "fila" }, h("span", { text: "Envío" }), h("span", { text: money(cur.envio) })) : null,
        h("div", { class: "fila" }, h("b", { text: "Total" }), h("b", { text: money(cur.total) })),
        h("div", { class: "fila" }, h("span", { text: "Pagado" }), h("span", { text: money(p.pagado || 0) })),
        saldo > 0 ? h("div", { class: "fila" }, h("b", { text: "Falta cobrar" }), h("b", { text: money(saldo) })) : null,
        p.review ? h("p", { class: "err", text: p.review.reason === "monto"
          ? `Mercado Pago cobró ${money(p.review.paid)} y se esperaban ${money(p.review.expected)}. Revisá la operación ${p.review.paymentId} y marcá el pago a mano.`
          : `El pago ${p.review.paymentId} fue devuelto o desconocido por el cliente.` }) : null,
        activo ? h("div", { class: "btn-row" },
          cur.status === "pendiente" && p.adelanto > 0 && !p.paid
            ? h("button", { class: "btn btn--sm", type: "button", text: p.metodo === "transferencia" ? `Recibí la transferencia (${money(p.adelanto)})` : `Recibí el pago (${money(p.adelanto)})`, onclick: (e) => accion(e.target, "pago", { monto: "adelanto" }, "Pago registrado: pedido confirmado") })
            : null,
          saldo > 0 ? h("button", { class: "btn btn--ghost btn--sm", type: "button", text: `Cobré todo (${money(saldo)})`, onclick: (e) => accion(e.target, "pago", { monto: "total" }, "Pedido cobrado") }) : null,
          (p.pagado || 0) > 0 ? h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Marcar sin pagar", onclick: (e) => { if (confirm("¿Marcar este pedido como no pagado?")) accion(e.target, "pago", { monto: "nada" }, "Pago desmarcado"); } }) : null)
          : null);

      // ---------- Estado ----------
      const estados = activo ? h("div", { class: "btn-row" },
        ["confirmado", "listo"].map((s) => h("button", {
          class: "btn btn--ghost btn--sm", type: "button", "aria-pressed": String(cur.status === s), disabled: cur.status === s, text: STATUS_LABEL[s],
          onclick: (e) => accion(e.target, "estado", { estado: s }, "Pedido: " + STATUS_LABEL[s].toLowerCase()),
        })),
        h("button", { class: "btn btn--sm", type: "button", disabled: !llego || cur.status === "entregado", text: saldo > 0 ? `Entregado y cobrado (${money(saldo)})` : "Entregado",
          title: llego ? "" : "Se puede marcar desde el día del pedido",
          onclick: (e) => accion(e.target, "estado", { estado: "entregado", cobrado: true }, "Pedido entregado") }),
        h("button", { class: "btn btn--danger btn--sm", type: "button", disabled: !llego || cur.status === "no_retiro", text: cur.modo === "envio" ? "No se pudo entregar" : "No retiró",
          onclick: (e) => accion(e.target, "estado", { estado: "no_retiro" }, "Marcado como no retirado") }))
        : null;

      // ---------- WhatsApp ----------
      const origin = location.origin;
      const wa = activo ? h("div", { class: "wa-row" },
        cur.status === "pendiente" && p.metodo === "transferencia" && !p.paid ? waBtn("Pedir la transferencia", waUrl(cur.phone, mensajes.transferencia(cur, cfg)), "pago") : null,
        cur.status === "pendiente" && p.metodo === "mercadopago" && p.payUrl && !p.paid ? waBtn("Mandar link de pago", waUrl(cur.phone, mensajes.pagoMp(cur)), "pago") : null,
        cur.status === "confirmado" ? waBtn("Confirmar por WhatsApp", waUrl(cur.phone, mensajes.confirmado(cur, cfg, origin)), "confirmado") : null,
        cur.date === addDays(hoy, 1) && ["confirmado", "listo"].includes(cur.status) ? waBtn("Recordatorio", waUrl(cur.phone, mensajes.recordatorio(cur, cfg)), "recordatorio") : null,
        ["confirmado", "listo"].includes(cur.status) ? waBtn("Avisar que está listo", waUrl(cur.phone, mensajes.listo(cur, cfg)), "listo") : null,
        cur.modo === "envio" && ["confirmado", "listo"].includes(cur.status) && llego ? waBtn("En camino", waUrl(cur.phone, mensajes.encamino(cur, cfg)), "encamino") : null,
        cur.movedFrom ? waBtn("Avisar el cambio", waUrl(cur.phone, mensajes.reprogramado(cur, cfg))) : null,
        cur.status === "no_retiro" ? waBtn("Escribirle", waUrl(cur.phone, mensajes.noRetiro(cur, cfg))) : null,
        waBtn("Abrir chat", waUrl(cur.phone, `¡Hola ${cur.name.split(" ")[0]}! Te escribo por tu pedido #${cur.code}.`), null, "btn btn--ghost btn--sm"))
        : null;

      // ---------- Nota interna ----------
      const nota = h("textarea", { maxlength: "500", rows: "2", placeholder: "Solo la ves vos. Ej: paga con billete grande", value: cur.notaInterna || "" });
      const notaBox = activo ? h("div", { class: "field" }, h("span", { text: "Nota interna" }), nota,
        h("div", { class: "btn-row" }, h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Guardar nota", onclick: (e) => accion(e.target, "nota", { nota: nota.value }, "Nota guardada") })))
        : null;

      // ---------- Cambiar fecha ----------
      let mover = null;
      if (activo && !(p.metodo === "mercadopago" && cur.status === "pendiente" && !p.paid)) {
        const fecha = h("input", { type: "date", min: hoy, value: cur.date });
        const franja = h("select");
        const llenar = () => {
          const d = fecha.value;
          const fs = isDateKey(d) ? cfg.franjas.filter((f) => (!f.dias.length || f.dias.includes(dowOf(d))) && (f.tipo === "ambos" || f.tipo === cur.modo)) : [];
          fill(franja, ...fs.map((f) => h("option", { value: f.id, text: franjaTxt(f), selected: f.id === cur.franja.id })));
        };
        fecha.addEventListener("change", llenar);
        llenar();
        const btn = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Cambiar día u horario" });
        btn.onclick = async () => {
          if (!franja.value) return toast("Ese día no tiene horarios.", true);
          btn.disabled = true;
          try {
            const r = await api.pedido(cur.code, "reprogramar", { date: fecha.value, franja: franja.value });
            listo("Pedido cambiado. Avisale al cliente por WhatsApp.", r.pedido);
          } catch (e) {
            if (e.data?.puedeForzar && confirm(e.message + "\n\n¿Querés pasarlo igual a ese día (supera el cupo)?")) {
              try {
                const r = await api.pedido(cur.code, "reprogramar", { date: fecha.value, franja: franja.value, forzar: true });
                listo("Pedido cambiado. Avisale al cliente por WhatsApp.", r.pedido);
              } catch (e2) { toast(e2.message, true); }
            } else if (!e.data?.puedeForzar) toast(e.message, true);
          }
          btn.disabled = false;
        };
        mover = h("details", {}, h("summary", { text: "Cambiar día u horario" }),
          h("div", { class: "form-grid two" }, h("label", { class: "field" }, h("span", { text: "Día" }), fecha), h("label", { class: "field" }, h("span", { text: "Horario" }), franja)),
          h("div", { class: "btn-row" }, btn));
      }

      const cancelar = activo ? h("button", { class: "btn btn--danger btn--sm", type: "button", text: "Cancelar pedido", onclick: async (e) => {
        const aviso = (p.pagado || 0) > 0 ? `\n\nEste pedido tiene ${money(p.pagado)} pagados: acordate de devolverlos.` : "";
        if (!confirm(`¿Cancelar el pedido #${cur.code}? Se libera el cupo.${aviso}`)) return;
        const r = await accion(e.target, "cancelar", {}, "Pedido cancelado");
        if (r) {
          const url = waUrl(cur.phone, mensajes.cancelado(cur, cfg));
          fill(root, h("p", { text: "El pedido quedó cancelado y el cupo se liberó." }),
            url ? h("a", { class: "btn btn--wa", href: url, target: "_blank", rel: "noopener noreferrer", text: "Avisarle al cliente" }) : null,
            h("button", { class: "btn btn--ghost", type: "button", text: "Cerrar", onclick: close }));
        }
      } }) : null;

      fill(root, 
        h("div", { class: "btn-row" }, chip(cur.status), pagoChip(cur)),
        datos,
        h("h3", { text: "Productos" }), items, totales,
        estados ? h("h3", { text: "Estado" }) : null, estados,
        wa ? h("h3", { text: "Mensajes" }) : null, wa,
        notaBox, mover,
        cancelar ? h("div", { class: "btn-row" }, cancelar) : null
      );
    };
    pintar();
    return root;
  });
}
