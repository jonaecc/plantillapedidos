// Reglas del negocio compartidas entre el navegador y el servidor (funciones de Netlify).
// El servidor es siempre la autoridad: el navegador usa estas reglas solo para mostrar y avisar rápido.
// Los valores editables viven en la configuración (panel → Ajustes) y en los productos (panel → Productos).

import { NEGOCIO } from "./negocio.mjs";

export const TZ = "America/Argentina/Buenos_Aires";
export const TZ_OFFSET = "-03:00"; // Argentina no usa horario de verano

// ---------- Estados de un pedido ----------
export const STATUSES = ["pendiente", "confirmado", "listo", "entregado", "no_retiro", "cancelado"];
export const STATUS_LABEL = {
  pendiente: "Pendiente",
  confirmado: "Confirmado",
  listo: "Listo",
  entregado: "Entregado",
  no_retiro: "No retiró",
  cancelado: "Cancelado",
};
export const METODO_LABEL = { mercadopago: "Mercado Pago", transferencia: "Transferencia", efectivo: "Al retirar / recibir" };
// Pagar en efectivo según el tipo de pedido, y cómo se llama cada tipo
export const PAGAR_EFECTIVO = { retiro: "Pagar al retirar", envio: "Pagar al recibir" };
export const TIPO_PEDIDO = { retiro: "pedidos para retirar", envio: "envíos" };
export const MODO_LABEL = { retiro: "Retiro", envio: "Envío" };

// ---------- Utilidades ----------
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/;
export const ID_RE = /^[a-z][a-z0-9]{5,15}$/;
export const isId = (v) => typeof v === "string" && ID_RE.test(v);

export const int = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};
// Texto de una línea: sin caracteres de control ni < >
export const text = (v, max) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
// Texto de varias líneas (política, notas): conserva los saltos de línea
export const longText = (v, max) =>
  String(v ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

const ALFA = "abcdefghijkmnpqrstuvwxyz23456789"; // sin letras/números que se confunden (l, 1, o, 0)
export function randomId(prefix = "", n = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return prefix + Array.from(bytes, (b) => ALFA[b % ALFA.length]).join("");
}

export const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("es-AR");

// ---------- Fechas (siempre en hora de Argentina, sin depender del reloj/zona del celular) ----------
export const pad = (n) => String(n).padStart(2, "0");
export function todayAR(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export const parseKey = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return { y, m, d };
};
export const addDays = (key, n) => {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const dowOf = (key) => {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
export const atMs = (key, time) => Date.parse(`${key}T${time}:00${TZ_OFFSET}`);
export const isDateKey = (s) => typeof s === "string" && DATE_RE.test(s) && !Number.isNaN(atMs(s, "00:00"));

// ---------- Teléfonos ----------
// Devuelve los dígitos listos para wa.me (Argentina: celulares con 549).
export function waDigits(phone) {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (String(phone).trim().startsWith("+")) return d;
  d = d.replace(/^0+/, "");
  if (d.startsWith("54")) return d.startsWith("549") || d.length < 12 ? d : "549" + d.slice(2);
  if (d.length === 10) return "549" + d;
  return d;
}

// ============================================================================
//  Configuración
// ============================================================================
export const DEFAULT_CONFIG = {
  salon: NEGOCIO.nombre,
  waNumber: NEGOCIO.whatsapp,
  abierto: true, // false = la tienda no toma pedidos (vacaciones)
  avisoCerrado: "Por ahora no estamos tomando pedidos. ¡Volvemos pronto!",
  aviso: "", // mensaje destacado arriba de la tienda (opcional)
  daysAhead: NEGOCIO.diasAdelanto,
  closedDays: NEGOCIO.diasCerrados,
  cerrados: [], // fechas puntuales sin entregas (feriados, vacaciones): [{ date, motivo }]
  corte: NEGOCIO.corte,
  franjas: NEGOCIO.franjas.map((f, i) => ({ id: "franja" + (i + 1), desde: f.desde, hasta: f.hasta, tipo: "ambos", cupo: 0, dias: [] })),
  cupoDia: 0, // pedidos por día (0 = sin límite)
  minimo: 0, // compra mínima en pesos (0 = sin mínimo)
  retiro: { enabled: true, direccion: NEGOCIO.direccionRetiro, nota: "" },
  // Envío: metodo "barrios" (lista de barrios con su precio) o "distancia" (origen = ubicación del local; tramos = hasta cuántos km y cuánto cuesta, el último es el límite)
  envio: { enabled: false, metodo: "barrios", origen: null, tramos: [], barrios: [], gratisDesde: 0, nota: "" },
  pago: {
    mp: { enabled: false },
    transferencia: { enabled: false, alias: "", cbu: "", holder: "", nota: "" },
    // Pagar en efectivo: al retirar (retiro) o al recibir (envío). Se puede ofrecer en uno, en los dos o en ninguno.
    efectivo: { retiro: true, envio: true },
    // Seña por tipo de pedido. Se cobra al pedir por Mercado Pago o transferencia y el resto se paga al retirar o recibir.
    // desde: monto a partir del cual se pide (0 = siempre); por debajo, el pedido se paga como sin seña.
    // Sin seña se paga el total al pedir (Mercado Pago o transferencia) o en efectivo, si ese tipo de pedido lo permite.
    sena: { retiro: { enabled: false, percent: 50, desde: 0 }, envio: { enabled: false, percent: 50, desde: 0 } },
    holdMinutes: 30, // minutos que se guarda el cupo mientras se paga con Mercado Pago
  },
  politica: "",
  // Aviso diario por correo a quien administra el negocio con los pedidos de mañana
  reminders: { enabled: false, email: "", hour: 20 },
};

const cleanDays = (list) =>
  Array.isArray(list) ? [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];

// Devuelve { config, errors }. Con `strict` los datos inválidos generan errores en vez de corregirse en silencio.
export function normalizeConfig(raw, { strict = false, now = new Date() } = {}) {
  const d = DEFAULT_CONFIG;
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const errors = [];
  const err = (m) => strict && errors.push(m);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

  // Franjas horarias
  const franjas = [];
  const ids = new Set();
  for (const f of Array.isArray(r.franjas) ? r.franjas.slice(0, 8) : d.franjas) {
    const desde = String(f?.desde ?? ""), hasta = String(f?.hasta ?? "");
    if (!TIME_RE.test(desde) || !TIME_RE.test(hasta) || hasta <= desde) {
      err("Cada franja necesita un horario de inicio y uno de fin (el fin después del inicio).");
      continue;
    }
    let id = isId(f?.id) ? String(f.id) : randomId("f", 7);
    while (ids.has(id)) id = randomId("f", 7);
    ids.add(id);
    franjas.push({
      id, desde, hasta,
      tipo: ["retiro", "envio"].includes(f?.tipo) ? f.tipo : "ambos",
      cupo: int(f?.cupo, 0, 999, 0),
      dias: cleanDays(f?.dias),
    });
  }
  franjas.sort((a, b) => a.desde.localeCompare(b.desde));
  if (!franjas.length) {
    err("Tiene que haber al menos una franja horaria.");
    franjas.push(...structuredClone(d.franjas));
  }

  // Retiro y envío
  const ret = obj(r.retiro), env = obj(r.envio);
  const retiro = { enabled: ret.enabled !== false, direccion: text(ret.direccion ?? d.retiro.direccion, 120), nota: text(ret.nota, 160) };
  const o = obj(env.origen);
  const lat = Number(o.lat), lng = Number(o.lng), dirOrigen = text(o.direccion, 160);
  const origen = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && dirOrigen
    ? { direccion: dirOrigen, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } : null;
  const tramos = [];
  for (const t of Array.isArray(env.tramos) ? env.tramos.slice(0, 10) : []) {
    const km = Math.round(Number(t?.km) * 10) / 10;
    if (!(km > 0 && km <= 300)) { err("Cada tramo de envío necesita una distancia en km (más de 0)."); continue; }
    if (tramos.some((x) => x.km === km)) { err("Hay dos tramos de envío con la misma distancia."); continue; }
    tramos.push({ km, precio: int(t?.precio, 0, 10_000_000, 0) });
  }
  tramos.sort((a, b) => a.km - b.km);
  // Envío por barrio: el vendedor carga los barrios hasta donde llega y cuánto cuesta cada uno
  const barrios = [];
  const idsBarrio = new Set();
  for (const bb of Array.isArray(env.barrios) ? env.barrios.slice(0, 80) : []) {
    const n = text(bb?.n, 60);
    if (!n) { err("Cada barrio necesita un nombre."); continue; }
    if (barrios.some((x) => x.n.toLowerCase() === n.toLowerCase())) { err("Hay dos barrios con el mismo nombre."); continue; }
    let id = isId(bb?.id) ? String(bb.id) : randomId("b", 7);
    while (idsBarrio.has(id)) id = randomId("b", 7);
    idsBarrio.add(id);
    barrios.push({ id, n, precio: int(bb?.precio, 0, 10_000_000, 0) });
  }
  barrios.sort((a, c) => a.n.localeCompare(c.n, "es"));
  // Método de envío: el que eligió el vendedor; si nunca eligió, se respeta lo que ya tenía cargado (distancia) y, si no había nada, barrios
  const metodo = env.metodo === "barrios" || env.metodo === "distancia" ? env.metodo : tramos.length || origen ? "distancia" : "barrios";
  const envio = { enabled: env.enabled === true, metodo, origen, tramos, barrios, gratisDesde: int(env.gratisDesde, 0, 100_000_000, 0), nota: text(env.nota, 160) };
  if (envio.enabled && metodo === "barrios") {
    if (!barrios.length) { err("Para ofrecer envío cargá al menos un barrio."); envio.enabled = false; }
  } else if (envio.enabled) {
    if (!origen) { err("Para ofrecer envío, ubicá la dirección de tu local en el mapa."); envio.enabled = false; }
    else if (!tramos.length) { err("Para ofrecer envío cargá al menos un tramo de distancia."); envio.enabled = false; }
  }
  if (!retiro.enabled && !envio.enabled) { err("Activá el retiro, el envío o los dos."); retiro.enabled = true; }
  if (retiro.enabled && retiro.direccion.length < 3) err("Cargá la dirección de retiro.");

  // Pagos
  const p = obj(r.pago), tr = obj(p.transferencia), ef = obj(p.efectivo), mp = obj(p.mp), sn = obj(p.sena);
  // Efectivo y seña van por tipo de pedido (retiro / envío); lo que falte toma el valor predeterminado
  const efectivoDe = (modo) => (ef[modo] === undefined ? d.pago.efectivo[modo] : ef[modo] === true);
  const senaDe = (modo) => {
    const s = obj(sn[modo]);
    return { enabled: s.enabled === true, percent: int(s.percent, 5, 100, d.pago.sena[modo].percent), desde: int(s.desde, 0, 10_000_000, 0) };
  };
  const alias = text(tr.alias, 20), cbu = String(tr.cbu ?? "").replace(/\D/g, "");
  const pago = {
    mp: { enabled: mp.enabled === true },
    transferencia: { enabled: tr.enabled === true, alias, cbu, holder: text(tr.holder, 60), nota: text(tr.nota, 160) },
    efectivo: { retiro: efectivoDe("retiro"), envio: efectivoDe("envio") },
    sena: { retiro: senaDe("retiro"), envio: senaDe("envio") },
    holdMinutes: int(p.holdMinutes, 10, 120, d.pago.holdMinutes),
  };
  if (alias && !/^[A-Za-z0-9._-]{6,20}$/.test(alias)) { err("El alias debe tener entre 6 y 20 caracteres (letras, números, punto o guion)."); pago.transferencia.alias = ""; }
  if (cbu && cbu.length !== 22) { err("El CBU/CVU debe tener 22 números."); pago.transferencia.cbu = ""; }
  if (pago.transferencia.enabled && !pago.transferencia.alias && !pago.transferencia.cbu) {
    err("Para cobrar por transferencia cargá un alias o un CBU.");
    pago.transferencia.enabled = false;
  }
  for (const modo of ["retiro", "envio"]) {
    const s = pago.sena[modo];
    // La seña necesita un medio para cobrarse al pedir
    if (s.enabled && !pago.mp.enabled && !pago.transferencia.enabled) {
      err(`Para pedir seña en ${TIPO_PEDIDO[modo]} activá Mercado Pago o transferencia.`);
      s.enabled = false;
    }
    // Si la seña se pide siempre (desde = 0), pagar en efectivo sería una salida sin seña. Con un monto mínimo sí tiene sentido
    if (s.enabled && s.desde === 0 && pago.efectivo[modo]) {
      err(`Con seña en todos los ${TIPO_PEDIDO[modo]}, quien elige «${PAGAR_EFECTIVO[modo]}» no deja nada al pedir. Desactivá esa opción o indicá desde qué monto se pide seña.`);
      pago.efectivo[modo] = false;
    }
    if ((modo === "retiro" ? retiro.enabled : envio.enabled) && !pago.mp.enabled && !pago.transferencia.enabled && !pago.efectivo[modo]) {
      err(`Activá al menos una forma de pago en ${TIPO_PEDIDO[modo]}.`);
      pago.efectivo[modo] = true;
    }
  }

  // Días cerrados puntuales: solo se guardan los de hoy en adelante
  const hoy = todayAR(now);
  const cerrados = [];
  const vistos = new Set();
  for (const c of Array.isArray(r.cerrados) ? r.cerrados.slice(0, 200) : []) {
    const date = String(c?.date ?? "");
    if (!isDateKey(date)) { err("Hay una fecha cerrada inválida."); continue; }
    if (date < hoy || vistos.has(date)) continue;
    vistos.add(date);
    cerrados.push({ date, motivo: text(c?.motivo, 60) });
  }
  cerrados.sort((a, b) => a.date.localeCompare(b.date));

  const co = obj(r.corte);
  const corte = { dias: int(co.dias, 0, 14, d.corte.dias), hora: TIME_RE.test(String(co.hora)) ? co.hora : d.corte.hora };

  const rem = obj(r.reminders);
  const email = String(rem.email ?? "").trim().toLowerCase().slice(0, 120);
  const reminders = { enabled: rem.enabled === true, email: EMAIL_RE.test(email) ? email : "", hour: int(rem.hour, 6, 23, d.reminders.hour) };
  if (email && !reminders.email) err("El correo del aviso diario no parece válido.");
  if (reminders.enabled && !reminders.email) {
    if (!email) err("Para activar el aviso diario cargá el correo donde querés recibirlo.");
    reminders.enabled = false;
  }

  const closed = r.closedDays === undefined ? d.closedDays : cleanDays(r.closedDays);
  if (closed.length >= 7) err("No podés cerrar los 7 días de la semana.");
  const wa = String(r.waNumber ?? d.waNumber).replace(/\D/g, "");
  if (wa.length < 8 || wa.length > 15) err("El WhatsApp del negocio no parece válido.");

  const config = {
    salon: text(r.salon, 40) || d.salon,
    waNumber: wa.length >= 8 && wa.length <= 15 ? wa : d.waNumber,
    abierto: r.abierto !== false,
    avisoCerrado: text(r.avisoCerrado ?? d.avisoCerrado, 160) || d.avisoCerrado,
    aviso: text(r.aviso, 200),
    daysAhead: int(r.daysAhead, 1, 90, d.daysAhead),
    closedDays: closed.length >= 7 ? d.closedDays : closed,
    cerrados,
    corte,
    franjas,
    cupoDia: int(r.cupoDia, 0, 9999, 0),
    minimo: int(r.minimo, 0, 100_000_000, 0),
    retiro,
    envio,
    pago,
    politica: longText(r.politica, 800),
    reminders,
  };
  return { config, errors };
}

// ============================================================================
//  Productos
// ============================================================================
export const DEFAULT_PRODUCTS = NEGOCIO.productos.map((p, i) => ({ id: "pejemplo" + (i + 1), ...p }));

// Devuelve { product, errors }
export function normalizeProduct(raw, { strict = false } = {}) {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const errors = [];
  const err = (m) => strict && errors.push(m);
  const n = text(r.n, 60);
  if (n.length < 2) err("El producto necesita un nombre de al menos 2 letras.");
  // Un precio inválido no se guarda como $0 en silencio (el producto saldría gratis): se avisa
  const precioOk = r.price == null || r.price === "" || (Number.isFinite(Number(r.price)) && Number(r.price) >= 0 && Number(r.price) <= 100_000_000);
  if (!precioOk) err("El precio no es válido. Escribí solo números, entre 0 y 100.000.000.");

  const opciones = [];
  for (const g of Array.isArray(r.opciones) ? r.opciones.slice(0, 4) : []) {
    const gn = text(g?.n, 30);
    const choices = [];
    const seen = new Set();
    for (const c of Array.isArray(g?.choices) ? g.choices.slice(0, 12) : []) {
      const cn = text(c?.n, 40);
      if (!cn || seen.has(cn.toLowerCase())) continue;
      seen.add(cn.toLowerCase());
      choices.push({ n: cn, d: int(c?.d, -10_000_000, 10_000_000, 0) });
    }
    if (!gn || !choices.length) { err("Cada grupo de opciones necesita un nombre y al menos una opción."); continue; }
    opciones.push({ n: gn, req: g?.req !== false, choices });
  }

  const desde = isDateKey(r.desde) ? r.desde : "";
  const hasta = isDateKey(r.hasta) ? r.hasta : "";
  if (desde && hasta && hasta < desde) err("La fecha «hasta» de la temporada es anterior a «desde».");

  const product = {
    id: isId(r.id) ? String(r.id) : randomId("p", 9),
    n: n || "Producto",
    desc: longText(r.desc, 300),
    cat: text(r.cat, 30) || "Productos",
    price: int(r.price, 0, 100_000_000, 0),
    foto: /^[a-z0-9]{10,40}$/.test(String(r.foto ?? "")) ? r.foto : "",
    activo: r.activo !== false,
    dias: cleanDays(r.dias), // días de la semana en que se ofrece (vacío = todos los días abiertos)
    desde, hasta: desde && hasta && hasta < desde ? "" : hasta, // temporada (opcional)
    anticipacion: int(r.anticipacion, 0, 30, 0), // días mínimos de anticipación (0 = la hora de corte general)
    cupo: int(r.cupo, 0, 9999, 0), // unidades por día (0 = sin límite)
    maxPorPedido: int(r.maxPorPedido, 1, 99, 20),
    opciones,
    mensaje: r.mensaje === true, // permite escribir un mensaje o dedicatoria
    mensajeLabel: text(r.mensajeLabel, 40) || "Mensaje o dedicatoria",
    agotado: (Array.isArray(r.agotado) ? r.agotado : []).filter(isDateKey).slice(0, 120).sort(),
    orden: int(r.orden, 0, 9999, 0),
  };
  return { product, errors };
}

export function normalizeProducts(list) {
  const out = [];
  const ids = new Set();
  for (const raw of Array.isArray(list) ? list.slice(0, 300) : []) {
    const { product } = normalizeProduct(raw);
    while (ids.has(product.id)) product.id = randomId("p", 9);
    ids.add(product.id);
    out.push(product);
  }
  return out.sort((a, b) => a.orden - b.orden || a.n.localeCompare(b.n, "es"));
}

// ============================================================================
//  Disponibilidad: fechas, franjas y productos
// ============================================================================
export const dayClosed = (cfg, date) => cfg.closedDays.includes(dowOf(date)) || cfg.cerrados.some((c) => c.date === date);
// Momento límite para pedir algo que se entrega `date`, con `dias` de anticipación
export const cutoffMs = (cfg, date, dias) => atMs(addDays(date, -dias), cfg.corte.hora);
export const productLead = (cfg, p) => Math.max(cfg.corte.dias, p.anticipacion || 0);

// Días en que se puede recibir un pedido (con al menos la anticipación general)
export function orderDays(cfg, now = new Date()) {
  const t = todayAR(now);
  const out = [];
  for (let i = 0; i <= cfg.daysAhead; i++) {
    const k = addDays(t, i);
    if (!dayClosed(cfg, k) && cutoffMs(cfg, k, cfg.corte.dias) > now.getTime()) out.push(k);
  }
  return out;
}

// Franjas que corresponden a un día y a un modo ("retiro" o "envio"), sin mirar la hora. Es la única regla de "qué franja va qué día":
// la usan la tienda, el servidor y el panel (también al cargar o reprogramar un pedido a mano).
export const franjasQueAplican = (cfg, date, modo) =>
  isDateKey(date) ? cfg.franjas.filter((f) => (!f.dias.length || f.dias.includes(dowOf(date))) && (f.tipo === "ambos" || f.tipo === modo)) : [];

// Lo mismo, pero las que ya empezaron no se ofrecen
export const franjasDelDia = (cfg, date, modo, now = new Date()) =>
  franjasQueAplican(cfg, date, modo).filter((f) => atMs(date, f.desde) > now.getTime());

// ¿Se puede pedir este producto para esa fecha? Devuelve null si sí, o el motivo.
export function productBlock(cfg, p, date, now = new Date()) {
  if (!p.activo) return "no disponible";
  if (p.dias.length && !p.dias.includes(dowOf(date))) return "no se hace ese día";
  if (p.desde && date < p.desde) return "todavía no está disponible";
  if (p.hasta && date > p.hasta) return "fuera de temporada";
  if (p.agotado.includes(date)) return "agotado";
  if (cutoffMs(cfg, date, productLead(cfg, p)) <= now.getTime()) return `se pide con ${productLead(cfg, p)} día${productLead(cfg, p) === 1 ? "" : "s"} de anticipación`;
  return null;
}

// ============================================================================
//  Precios
// ============================================================================
export function unitPrice(p, chosen) {
  let price = p.price;
  for (const c of chosen) price += c.d || 0;
  return Math.max(0, price);
}

// ---------- Envío por distancia (en línea recta desde el local) ----------
export const kmTxt = (km) => String(km).replace(".", ",") + " km";
export function distanciaKm(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.ceil(6371 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}
export const tramoPara = (envio, km) => envio.tramos.find((t) => km <= t.km) || null;
export const envioMaxKm = (envio) => envio.tramos.at(-1)?.km ?? 0;
// ¿El envío se cobra por barrio (lista del vendedor) en vez de por distancia?
export const enviaPorBarrio = (envio) => envio.metodo === "barrios";

// Lo que se responde al medir una distancia: cuánto es, si llegamos y cuánto cuesta (una sola forma para la tienda y el panel)
export function envioPorKm(envio, km) {
  const t = tramoPara(envio, km);
  return { km, kmTxt: kmTxt(km), fuera: !t, maxKm: envioMaxKm(envio), maxKmTxt: kmTxt(envioMaxKm(envio)), precio: t ? t.precio : null };
}

// A dónde y a qué precio se envía: la única cuenta de «barrio o distancia → zona». La usan el servidor (para cobrar), la tienda y el panel
// (para mostrar el total), así nunca difieren. Devuelve { zona } o { error } con el motivo en palabras para el cliente.
export function zonaDeEnvio(envio, { barrio, km, porGps = false } = {}) {
  if (enviaPorBarrio(envio)) {
    // El precio sale de la lista que cargó el vendedor (nunca del navegador)
    const b = envio.barrios.find((x) => x.id === String(barrio ?? ""));
    if (!b) return { error: "Elegí tu barrio para calcular el envío." };
    return { zona: { id: b.id, n: b.n, precio: b.precio, gratisDesde: envio.gratisDesde } };
  }
  if (!(typeof km === "number" && km >= 0 && km <= 500)) return { error: "No pudimos calcular la distancia a tu dirección. Revisá que tenga calle, número y localidad." };
  const t = tramoPara(envio, km);
  if (!t) return { error: `Tu dirección queda a ${kmTxt(km)} y llegamos hasta ${kmTxt(envioMaxKm(envio))}.` };
  return { zona: { id: "km", n: kmTxt(km) + (porGps ? " · por GPS" : ""), km, precio: t.precio, gratisDesde: envio.gratisDesde } };
}

export function shippingCost(zona, subtotal) {
  if (!zona) return 0;
  if (zona.gratisDesde > 0 && subtotal >= zona.gratisDesde) return 0;
  return zona.precio;
}

// ¿Este pedido exige seña? Solo si ese tipo de pedido (retiro o envío) la pide y el total llega al monto mínimo (desde = 0: siempre)
export const exigeSena = (cfg, modo, total) => {
  const s = cfg.pago.sena?.[modo];
  return !!s?.enabled && total >= (s.desde || 0);
};
// ¿Se ofrece pagar en efectivo en este pedido? Si exige seña, no: alcanzaría con elegirlo para saltearla
export const efectivoOfrecido = (cfg, modo, total) => cfg.pago.efectivo?.[modo] === true && !exigeSena(cfg, modo, total);

// Cuánto se cobra al hacer el pedido según el medio de pago (en efectivo no se cobra nada al pedir)
export function upfront(cfg, metodo, total, modo) {
  if (metodo === "efectivo" || !(total > 0)) return 0;
  if (!exigeSena(cfg, modo, total)) return total;
  const raw = (total * cfg.pago.sena[modo].percent) / 100;
  return Math.min(total, Math.max(100, Math.round(raw / 100) * 100));
}

// Lo que decide la pantalla de confirmar, calculado en un solo lugar (y probado): envío, total, formas de pago que se ofrecen,
// cuánto se paga ahora y cuánto al recibir. `cfg` es la configuración pública de la tienda (la que baja del servidor).
// El servidor igual lo vuelve a calcular al tomar el pedido: esto solo sirve para mostrar y avisar rápido.
export function resumenPedido(cfg, { modo, subtotal, zona = null, metodo = null }) {
  const envio = modo === "envio" ? shippingCost(zona, subtotal) : 0;
  const total = subtotal + envio;
  const cobro = { pago: { efectivo: cfg.efectivo, sena: cfg.sena } };
  // Se ofrecen los medios que el vendedor activó para este tipo de pedido y este total (con seña obligatoria no hay efectivo)
  const metodos = cfg.metodos.filter((m) => m !== "efectivo" || efectivoOfrecido(cobro, modo, total));
  // Si el medio elegido ya no se ofrece, hay que elegir de nuevo; si queda uno solo, queda elegido
  const elegido = metodo && metodos.includes(metodo) ? metodo : metodos.length === 1 ? metodos[0] : null;
  const adelanto = Object.fromEntries(metodos.map((m) => [m, upfront(cobro, m, total, modo)]));
  const ahora = elegido ? adelanto[elegido] : 0;
  return {
    envio, total, metodos, metodo: elegido, adelanto, ahora,
    alRecibir: elegido ? total - ahora : 0,
    minimoFalta: cfg.minimo > 0 && subtotal < cfg.minimo ? cfg.minimo - subtotal : 0,
    // Sin ninguna forma de pago (por ejemplo, Mercado Pago desconectado) no se puede confirmar desde la web
    sePuedePagar: metodos.length > 0,
  };
}

// Medios de pago que ve el cliente (Mercado Pago solo si además está conectado).
// Con `modo` y `total` se tiene en cuenta ese pedido; sin ellos, es la lista general (efectivo si algún tipo de pedido lo permite)
export const metodosActivos = (cfg, mpReady = true, modo, total) =>
  ["mercadopago", "transferencia", "efectivo"].filter((m) =>
    m === "mercadopago" ? cfg.pago.mp.enabled && mpReady
      : m === "transferencia" ? cfg.pago.transferencia.enabled
      : modo === undefined ? cfg.pago.efectivo.retiro || cfg.pago.efectivo.envio
      : efectivoOfrecido(cfg, modo, total)
  );
// Tipos de pedido activos que, con lo que está conectado hoy, se quedan sin ninguna forma de pago (para avisar al vendedor).
// Se prueba con un pedido mínimo y con uno enorme, porque la seña desde un monto cambia las opciones según el total
export const modosSinPago = (cfg, mpReady) =>
  modosActivos(cfg).filter((modo) => [1, Number.MAX_SAFE_INTEGER].some((total) => !metodosActivos(cfg, mpReady, modo, total).length));
export const modosActivos = (cfg) => [cfg.retiro.enabled && "retiro", cfg.envio.enabled && "envio"].filter(Boolean);

// ¿La dirección de entrega tiene una calle y un número? Para lugares sin numeración sirve «s/n».
// Es una revisión mínima: no confirma que la dirección exista, solo que no esté vacía ni sea puro texto suelto.
export const MSG_DIRECCION = "Escribí la dirección de entrega con calle y número (por ejemplo: Mitre 456, Bariloche). Si no tiene número, poné «s/n».";
export function direccionCompleta(d) {
  const t = String(d ?? "").trim();
  if (t.length < 5 || !/[a-zñáéíóúü]/i.test(t)) return false;
  if (/^ubicaci[oó]n marcada/i.test(t)) return false; // texto de relleno con coordenadas, no es una calle
  return /\d/.test(t) || /(^|[^a-z])s\/n($|[^a-z])|sin n[uú]mero/i.test(t);
}

// ============================================================================
//  Validación de un pedido (el servidor es la autoridad; el navegador solo avisa rápido)
// ============================================================================
export function validateOrder(b, cfg, products, { now = new Date(), mpReady = true, manual = false, km = null, porGps = false } = {}) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "Datos inválidos." };
  if (b.website) return { error: "Datos inválidos." }; // campo trampa anti-bots
  if (!cfg.abierto && !manual) return { error: cfg.avisoCerrado };

  const modo = String(b.modo ?? "");
  if (!modosActivos(cfg).includes(modo)) return { error: "Elegí si retirás o te lo enviamos." };

  const date = String(b.date ?? "");
  // Desde el panel se puede cargar un pedido para hoy o cualquier día futuro, aunque haya pasado la hora de corte
  const fechaOk = manual ? isDateKey(date) && date >= todayAR(now) && !dayClosed(cfg, date) : orderDays(cfg, now).includes(date);
  if (!fechaOk) return { error: "Esa fecha no está disponible." };

  const franja = (manual ? franjasQueAplican(cfg, date, modo) : franjasDelDia(cfg, date, modo, now)).find((f) => f.id === b.franja);
  if (!franja) return { error: "Elegí una franja horaria disponible." };

  if (!Array.isArray(b.items) || !b.items.length) return { error: "Tu pedido está vacío." };
  if (b.items.length > 40) return { error: "Demasiados productos en un solo pedido." };
  const byId = new Map(products.map((p) => [p.id, p]));
  const items = [];
  const units = {};
  for (const it of b.items) {
    const p = byId.get(String(it?.pid ?? ""));
    if (!p) return { error: "Uno de los productos ya no está disponible. Actualizá la página." };
    const block = manual ? (p.activo ? null : "no disponible") : productBlock(cfg, p, date, now);
    if (block) return { error: `«${p.n}»: ${block} para esa fecha.` };
    const qty = int(it?.qty, 1, p.maxPorPedido, 0);
    if (!qty) return { error: `«${p.n}»: elegí una cantidad entre 1 y ${p.maxPorPedido}.` };
    const elegidas = Array.isArray(it?.opts) ? it.opts : [];
    const chosen = [];
    for (const g of p.opciones) {
      const pick = elegidas.find((o) => o?.g === g.n);
      const c = pick ? g.choices.find((x) => x.n === pick.c) : null;
      if (pick && !c) return { error: `«${p.n}»: la opción elegida en «${g.n}» ya no existe. Actualizá la página.` };
      if (!c && g.req) return { error: `«${p.n}»: elegí ${g.n.toLowerCase()}.` };
      if (c) chosen.push({ g: g.n, c: c.n, d: c.d });
    }
    const mensaje = p.mensaje ? text(it?.mensaje, 80) : "";
    const unit = unitPrice(p, chosen);
    units[p.id] = (units[p.id] || 0) + qty;
    if (units[p.id] > p.maxPorPedido) return { error: `«${p.n}»: podés pedir hasta ${p.maxPorPedido} por pedido.` };
    items.push({ pid: p.id, n: p.n, qty, unit, opts: chosen.map(({ g, c }) => ({ g, c })), mensaje, subtotal: unit * qty });
  }
  const subtotal = items.reduce((s, i) => s + i.subtotal, 0);
  if (!manual && cfg.minimo > 0 && subtotal < cfg.minimo) return { error: `La compra mínima es de ${money(cfg.minimo)}.` };

  let zona = null, direccion = "";
  if (modo === "envio") {
    direccion = text(b.direccion, 120);
    if (!direccionCompleta(direccion)) return { error: MSG_DIRECCION };
    // Piso / depto va aparte (en distancia, para no confundir al mapa); en el pedido queda pegado a la dirección
    const piso = text(b.piso, 40);
    if (piso) direccion = `${direccion} · ${piso}`;
    // Por barrio, el precio sale de la lista; por distancia, el km lo calculó el servidor con el mapa (nunca viene del navegador)
    const z = zonaDeEnvio(cfg.envio, { barrio: b.barrio, km, porGps });
    if (z.error) return { error: z.error };
    zona = z.zona;
  }
  const envio = shippingCost(zona, subtotal);

  const name = text(b.name, 60);
  if (name.length < 2) return { error: "Escribí tu nombre (entre 2 y 60 letras)." };
  const phone = String(b.phone ?? "").trim().replace(/[^\d+]/g, "");
  if (phone.replace(/\D/g, "").length < 8 || phone.length > 20) return { error: "Escribí un WhatsApp válido para avisarte de tu pedido." };

  const total = subtotal + envio;
  const metodo = String(b.metodo ?? "");
  if (!manual && metodo === "efectivo" && cfg.pago.efectivo[modo] && exigeSena(cfg, modo, total)) {
    return { error: "Para este pedido se pide una seña: pagala con Mercado Pago o transferencia." };
  }
  if (!manual && !metodosActivos(cfg, mpReady, modo, total).includes(metodo)) return { error: "Elegí una forma de pago." };
  if (!manual && cfg.politica && b.acepta !== true) return { error: "Para seguir, aceptá las condiciones del pedido." };

  return {
    value: {
      date, modo,
      franja: { id: franja.id, desde: franja.desde, hasta: franja.hasta },
      zona: zona && { id: zona.id, n: zona.n, km: zona.km }, direccion,
      name, phone, nota: longText(b.nota, 300),
      items, subtotal, envio, total,
      metodo: manual ? (["mercadopago", "transferencia", "efectivo"].includes(metodo) ? metodo : "efectivo") : metodo,
      units,
    },
  };
}

// ============================================================================
//  Cupos: un "libro" por día con lo ya comprometido
//  { pedidos: n, franjas: { idFranja: n }, productos: { idProducto: unidades } }
// ============================================================================
export const emptyLedger = () => ({ pedidos: 0, franjas: {}, productos: {} });

// ¿Entra este pedido en los cupos? Devuelve null si entra, o el motivo.
export function capacityError(cfg, products, ledger, need) {
  const l = ledger || emptyLedger();
  if (cfg.cupoDia > 0 && l.pedidos + 1 > cfg.cupoDia) return "Ya no quedan lugares para ese día. Elegí otra fecha.";
  const f = cfg.franjas.find((x) => x.id === need.franja);
  if (f && f.cupo > 0 && (l.franjas[f.id] || 0) + 1 > f.cupo) return "Esa franja horaria se llenó. Elegí otra.";
  for (const [pid, qty] of Object.entries(need.units)) {
    const p = products.find((x) => x.id === pid);
    if (!p || !(p.cupo > 0)) continue;
    const libres = p.cupo - (l.productos[pid] || 0);
    if (qty > libres) return libres > 0 ? `De «${p.n}» quedan ${libres} para ese día.` : `«${p.n}» se agotó para ese día.`;
  }
  return null;
}

// Suma (sign = 1) o resta (sign = -1) un pedido al libro del día
export function applyToLedger(ledger, need, sign = 1) {
  const l = structuredClone(ledger || emptyLedger());
  const put = (obj, k, v) => {
    const n = Math.max(0, (obj[k] || 0) + v);
    if (n) obj[k] = n;
    else delete obj[k];
  };
  l.pedidos = Math.max(0, (l.pedidos || 0) + sign);
  put(l.franjas, need.franja, sign);
  for (const [pid, qty] of Object.entries(need.units)) put(l.productos, pid, sign * qty);
  return l;
}

// Lo que queda libre en un día (lo que ve el cliente; null = sin límite)
export function remaining(cfg, products, ledger, date) {
  const l = ledger || emptyLedger();
  const franjas = {};
  for (const f of cfg.franjas) franjas[f.id] = f.cupo > 0 ? Math.max(0, f.cupo - (l.franjas[f.id] || 0)) : null;
  const productos = {};
  for (const p of products) if (p.cupo > 0) productos[p.id] = Math.max(0, p.cupo - (l.productos[p.id] || 0));
  return { date, lleno: cfg.cupoDia > 0 && l.pedidos >= cfg.cupoDia, franjas, productos };
}

export const needOf = (order) => ({ franja: order.franja.id, units: order.units || unitsOf(order.items) });
export function unitsOf(items) {
  const u = {};
  for (const i of items || []) u[i.pid] = (u[i.pid] || 0) + i.qty;
  return u;
}

// ============================================================================
//  Producción: cuánto hay que preparar de cada cosa para un día (panel y correo diario)
// ============================================================================
export function produccion(orders) {
  const vivos = (orders || []).filter((o) => !o.archived && o.status !== "cancelado");
  const map = new Map();
  for (const o of vivos) {
    for (const it of o.items) {
      const p = map.get(it.pid) || { pid: it.pid, n: it.n, qty: 0, sinPagar: 0, variantes: new Map(), mensajes: [] };
      p.qty += it.qty;
      if (o.status === "pendiente") p.sinPagar += it.qty;
      const v = (it.opts || []).map((x) => x.c).join(" · ");
      if (v) p.variantes.set(v, (p.variantes.get(v) || 0) + it.qty);
      if (it.mensaje) p.mensajes.push({ code: o.code, name: o.name, qty: it.qty, variante: v, texto: it.mensaje });
      map.set(it.pid, p);
    }
  }
  const franjas = new Map();
  for (const o of vivos) {
    const k = o.franja.desde + "–" + o.franja.hasta;
    const f = franjas.get(k) || { franja: k, retiro: 0, envio: 0 };
    f[o.modo === "envio" ? "envio" : "retiro"]++;
    franjas.set(k, f);
  }
  return {
    pedidos: vivos.length,
    sinPagar: vivos.filter((o) => o.status === "pendiente").length,
    productos: [...map.values()]
      .map((p) => ({ ...p, variantes: [...p.variantes].map(([txt, qty]) => ({ txt, qty })).sort((a, b) => b.qty - a.qty) }))
      .sort((a, b) => a.n.localeCompare(b.n, "es")),
    franjas: [...franjas.values()].sort((a, b) => a.franja.localeCompare(b.franja)),
    envios: vivos.filter((o) => o.modo === "envio").map((o) => ({ code: o.code, name: o.name, phone: o.phone, zona: o.zona?.n || "", direccion: o.direccion, franja: o.franja })),
  };
}

// Texto de un ítem: "2× Torta (Chocolate · Grande)"
export const itemText = (i) => `${i.qty}× ${i.n}${i.opts?.length ? " (" + i.opts.map((o) => o.c).join(" · ") + ")" : ""}`;
export const saldoDe = (o) => Math.max(0, o.total - (o.pago?.pagado || 0));
