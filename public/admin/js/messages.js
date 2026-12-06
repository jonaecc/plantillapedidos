// Mensajes de WhatsApp listos para enviar. Quien atiende los ve armados y toca "Enviar": no escribe nada a mano.
import { waDigits, money, itemText, saldoDe } from "../../shared/rules.mjs";
import { fechaLarga, franjaTxt } from "../../shared/dom.js";

const first = (name) => String(name || "").split(" ")[0];

export function waUrl(phone, text) {
  const d = waDigits(phone);
  return d ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null;
}
const cobro = (o) => (saldoDe(o) > 0 ? ` Recordá que quedan ${money(saldoDe(o))} para abonar.` : "");
const linkPedido = (o, origin) => (o.token ? `\nSeguí tu pedido acá: ${origin}/?pedido=${o.code}.${o.token}` : "");

export const mensajes = {
  confirmado: (o, cfg, origin) =>
    `¡Hola ${first(o.name)}! Tu pedido #${o.code} quedó confirmado para el ${fechaLarga(o.date)}, de ${franjaTxt(o.franja)} (${o.modo === "envio" ? "envío a " + o.direccion : "retiro en " + cfg.retiro.direccion}).\n${o.items.map(itemText).join("\n")}${linkPedido(o, origin)}\n— ${cfg.salon}`,
  listo: (o, cfg) =>
    o.modo === "envio"
      ? `¡Hola ${first(o.name)}! Tu pedido #${o.code} ya está listo y sale para tu casa entre las ${o.franja.desde} y las ${o.franja.hasta} hs.${cobro(o)} — ${cfg.salon}`
      : `¡Hola ${first(o.name)}! Tu pedido #${o.code} ya está listo. Podés pasar a retirarlo hoy de ${franjaTxt(o.franja)} por ${cfg.retiro.direccion}.${cobro(o)} — ${cfg.salon}`,
  encamino: (o, cfg) => `¡Hola ${first(o.name)}! Tu pedido #${o.code} ya está en camino. ¡En un rato llega!${cobro(o)} — ${cfg.salon}`,
  recordatorio: (o, cfg) =>
    `¡Hola ${first(o.name)}! Te recuerdo que tu pedido #${o.code} es para mañana, ${fechaLarga(o.date)}, de ${franjaTxt(o.franja)}${o.modo === "envio" ? " (te lo llevamos)" : " (retiro en " + cfg.retiro.direccion + ")"}.${cobro(o)} ¡Gracias! — ${cfg.salon}`,
  transferencia: (o, cfg) => {
    const t = cfg.pago.transferencia;
    const cuenta = [t.alias && `alias ${t.alias}`, t.cbu && `CBU ${t.cbu}`].filter(Boolean).join(" · ");
    return `¡Hola ${first(o.name)}! Para confirmar tu pedido #${o.code} del ${fechaLarga(o.date)} falta la transferencia de ${money(o.pago.adelanto)}. Podés transferir a ${cuenta}${t.holder ? " (" + t.holder + ")" : ""} y mandarme el comprobante por acá. ¡Gracias!`;
  },
  pagoMp: (o) => `¡Hola ${first(o.name)}! Para confirmar tu pedido #${o.code} falta el pago de ${money(o.pago.adelanto)}. Podés pagarlo acá: ${o.pago.payUrl} ¡Gracias!`,
  reprogramado: (o, cfg) => `¡Hola ${first(o.name)}! Te cambié el pedido #${o.code}: ahora es para el ${fechaLarga(o.date)}, de ${franjaTxt(o.franja)}. ¿Te queda bien? — ${cfg.salon}`,
  cancelado: (o, cfg) => `¡Hola ${first(o.name)}! Te escribo porque tuvimos que cancelar tu pedido #${o.code} del ${fechaLarga(o.date)}.${o.pago.pagado > 0 ? ` Te devolvemos los ${money(o.pago.pagado)} que pagaste.` : ""} Disculpá las molestias. — ${cfg.salon}`,
  noRetiro: (o, cfg) => `¡Hola ${first(o.name)}! Hoy te esperábamos con tu pedido #${o.code} y no pudimos entregártelo. ¿Coordinamos para que lo retires? — ${cfg.salon}`,
  pagoHuerfano: (p, salon) => `¡Hola ${first(p.name)}! Recibimos tu pago de ${money(p.amount)}, pero no pudimos confirmar el pedido${p.code ? " #" + p.code : ""}. Te lo devolvemos por Mercado Pago. Disculpá las molestias. — ${salon}`,
  volver: (c, salon) => `¡Hola ${first(c.name)}! Hace un tiempo que no nos hacés un pedido. ¿Te tentamos con algo esta semana? — ${salon}`,
};
