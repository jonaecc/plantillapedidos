// Aviso diario por correo para quien administra: "esto es lo que hay que preparar y entregar mañana".
// A los clientes se les escribe por WhatsApp desde el panel con un toque; el sistema no les escribe por su cuenta.
import { TZ, addDays, itemText, money, produccion, saldoDe, todayAR } from "../../public/shared/rules.mjs";
import { loadConfig, readRange } from "./data.mjs";

const MARK = "aviso_"; // en "limites": una marca por día para no mandar el correo dos veces

export const arHour = (now = new Date()) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(now));

const fechaLarga = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
};

// Pedidos vivos de un día (sin cancelados), por franja
export const pedidosDe = (rows, date) =>
  rows.filter((r) => !r.archived && r.date === date && ["pendiente", "confirmado", "listo"].includes(r.status))
    .sort((a, b) => (a.franja.desde + a.created).localeCompare(b.franja.desde + b.created));

export function buildReminderEmail({ cfg, date, pedidos, panelUrl = "", prueba = false }) {
  const n = pedidos.length;
  const prod = produccion(pedidos);
  const cabecera = n ? `Pedidos para mañana, ${fechaLarga(date)}: ${n}` : `No hay pedidos para mañana, ${fechaLarga(date)}.`;
  const preparar = n
    ? "PARA PREPARAR\n" + prod.productos.map((p) => `· ${p.qty}× ${p.n}${p.variantes.length ? "  (" + p.variantes.map((v) => `${v.qty} ${v.txt}`).join(", ") + ")" : ""}`).join("\n")
    : "";
  const lista = n
    ? "PEDIDOS\n" + pedidos.map((o) => {
        const lugar = o.modo === "envio" ? `Envío a ${o.direccion} (${o.zona?.n || ""})` : "Retira";
        const pago = o.status === "pendiente" ? "FALTA EL PAGO" : saldoDe(o) > 0 ? `cobrar ${money(saldoDe(o))}` : "pagado";
        return `${o.franja.desde}-${o.franja.hasta} · #${o.code} · ${o.name} · ${o.phone}\n   ${o.items.map(itemText).join(", ")}\n   ${lugar} · ${pago}`;
      }).join("\n")
    : "";
  return {
    subject: `${prueba ? "[Prueba] " : ""}${n ? `Mañana tenés ${n} pedido${n === 1 ? "" : "s"}` : "Mañana no tenés pedidos"} · ${cfg.salon}`,
    text: [prueba ? "Este es un correo de prueba del aviso diario." : "", cabecera, preparar, lista, panelUrl ? "Ver en el panel: " + panelUrl : ""].filter((x) => x !== "").join("\n\n"),
  };
}

// Corre cada hora (tarea programada). Manda como mucho un correo por día, pasada la hora elegida en Ajustes.
export async function runDailyReminder(stores, { mailer, siteUrl = "", now = new Date() } = {}) {
  const cfg = await loadConfig(stores);
  const rem = cfg.reminders;
  if (!rem.enabled || !rem.email) return { enviado: false, motivo: "desactivado" };
  if (arHour(now) < rem.hour) return { enviado: false, motivo: "todavía no es la hora" };
  if (!mailer?.configured) return { enviado: false, motivo: "falta RESEND_API_KEY" };

  const date = addDays(todayAR(now), 1);
  const key = MARK + date;
  // Se reserva la marca antes de enviar: dos ejecuciones a la vez no mandan dos correos
  const claim = await stores.limites.setJSON(key, { at: now.getTime() }, { onlyIfNew: true });
  if (claim?.modified === false) return { enviado: false, motivo: "ya enviado" };

  try {
    const pedidos = pedidosDe(await readRange(stores, date, date, { archived: false }), date);
    if (!pedidos.length) return { enviado: false, motivo: "sin pedidos para mañana" }; // la marca queda: no se vuelve a revisar
    const mail = buildReminderEmail({ cfg, date, pedidos, panelUrl: siteUrl ? siteUrl.replace(/\/$/, "") + "/admin/#/produccion" : "" });
    await mailer.send({ to: rem.email, ...mail });
    return { enviado: true, pedidos: pedidos.length };
  } catch (e) {
    await stores.limites.delete(key); // no salió: la próxima hora lo intenta de nuevo
    throw e;
  }
}
