// API pública: /api/pedidos  (la tienda). Nunca devuelve datos de otros clientes.
import { createHash } from "node:crypto";
import {
  MSG_DIRECCION, direccionCompleta, distanciaKm, enviaPorBarrio, envioPorKm, isDateKey, metodosActivos, modosActivos, orderDays, remaining, saldoDe, text, todayAR, validateOrder,
} from "../../public/shared/rules.mjs";
import { json, readJson } from "../../core/http.mjs";
import {
  anotarIntento, claveIntento, findOrder, giveSlot, loadConfig, loadProducts, readLedger, soltarIntento, takeSlot, tokenOk, tomarIntento,
} from "./data.mjs";
import { buscarDireccionGuardada, coordValida, direccionDeCoordenadas, redondear } from "./geo.mjs";
import { GRACE_MINUTES, buildPreference, makeRef, parseRef } from "./mp.mjs";
import { applyPayment, createOrder, discardOrder, releaseExpired, startPayment } from "./pedido.mjs";

const POR_BARRIO = "El envío se calcula por barrio: elegí el tuyo en la lista.";

// Máximo de pedidos por dispositivo/red en un mismo día (frena a quien quiera llenar los cupos con pedidos falsos)
export const MAX_PER_IP_PER_DAY = 5;
// Consultas al mapa por dispositivo/red y por día (cuidan el servicio gratuito de mapas)
export const MAX_GEO_PER_IP_PER_DAY = 40;

// Lo que ve el cliente de cada producto (sin datos internos)
export const publicProduct = (p) => ({
  id: p.id, n: p.n, desc: p.desc, cat: p.cat, price: p.price, foto: p.foto, dias: p.dias, desde: p.desde, hasta: p.hasta,
  anticipacion: p.anticipacion, cupo: p.cupo > 0, maxPorPedido: p.maxPorPedido, opciones: p.opciones,
  mensaje: p.mensaje, mensajeLabel: p.mensajeLabel, agotado: p.agotado,
});

// Lo que el navegador necesita para dibujar la tienda. El alias/CBU NO se publica acá: se entrega recién al pedir.
export function publicConfig(cfg, products, mp, now = new Date()) {
  return {
    salon: cfg.salon,
    waNumber: cfg.waNumber,
    abierto: cfg.abierto,
    avisoCerrado: cfg.avisoCerrado,
    aviso: cfg.aviso,
    hoy: todayAR(now),
    dias: orderDays(cfg, now),
    daysAhead: cfg.daysAhead,
    closedDays: cfg.closedDays,
    cerrados: cfg.cerrados.map((c) => c.date),
    corte: cfg.corte,
    franjas: cfg.franjas.map(({ id, desde, hasta, tipo, dias }) => ({ id, desde, hasta, tipo, dias })),
    modos: modosActivos(cfg),
    retiro: cfg.retiro,
    envio: { enabled: cfg.envio.enabled, metodo: cfg.envio.metodo, tramos: cfg.envio.tramos, barrios: cfg.envio.barrios, gratisDesde: cfg.envio.gratisDesde, nota: cfg.envio.nota },
    metodos: metodosActivos(cfg, !!mp?.configured),
    efectivo: cfg.pago.efectivo,
    sena: cfg.pago.sena,
    holdMinutes: cfg.pago.holdMinutes,
    minimo: cfg.minimo,
    politica: cfg.politica,
    productos: products.filter((p) => p.activo).map(publicProduct),
  };
}

// Estado de un pedido para su dueño (el link de seguimiento lleva la clave secreta del pedido)
export function publicOrder(found, cfg, now = Date.now()) {
  const { rec, archived } = found;
  const p = rec.pago;
  const mpVencido = rec.status === "pendiente" && p.metodo === "mercadopago" && !p.paid && p.holdUntil && p.holdUntil + GRACE_MINUTES * 60000 < now;
  let estado = rec.status;
  if (archived) estado = rec.cancelReason === "sin_pago" ? "vencido" : "cancelado";
  else if (p.review) estado = "revision";
  else if (mpVencido) estado = "vencido";
  const esperandoMp = !archived && estado === "pendiente" && p.metodo === "mercadopago" && !p.paid;
  return {
    estado,
    ref: makeRef(rec),
    code: rec.code,
    created: rec.created,
    date: rec.date, franja: rec.franja, modo: rec.modo,
    zona: rec.zona, direccion: rec.modo === "envio" ? rec.direccion : "",
    retiro: rec.modo === "retiro" ? { direccion: cfg.retiro.direccion, nota: cfg.retiro.nota } : null,
    firstName: String(rec.name || "").split(" ")[0],
    items: rec.items.map(({ n, qty, opts, mensaje, subtotal }) => ({ n, qty, opts, mensaje, subtotal })),
    subtotal: rec.subtotal, envio: rec.envio, total: rec.total,
    pago: {
      metodo: p.metodo, adelanto: p.adelanto, pagado: p.pagado || 0, saldo: saldoDe(rec), paid: p.paid,
      holdUntil: esperandoMp ? p.holdUntil : null, payUrl: esperandoMp ? p.payUrl : null,
    },
    transferencia: !archived && p.metodo === "transferencia" && !p.paid
      ? { amount: p.adelanto, alias: cfg.pago.transferencia.alias, cbu: cfg.pago.transferencia.cbu, holder: cfg.pago.transferencia.holder, nota: cfg.pago.transferencia.nota }
      : null,
    waNumber: cfg.waNumber,
    salon: cfg.salon,
  };
}

export function createHandler(stores, { mp = null, siteUrl = "", geo = null, reverse = null } = {}) {
  const { limites } = stores;
  const ubicar = geo || ((q, bias) => buscarDireccionGuardada(stores, q, { bias, siteUrl }));

  const dirDeCoord = reverse || ((lat, lng) => direccionDeCoordenadas(stores, lat, lng, { siteUrl }));

  // Coordenadas que manda el navegador (GPS): se revisan siempre, nunca se confía en ellas tal cual
  const leerGps = (g) => {
    const lat = Number(g?.lat), lng = Number(g?.lng);
    return typeof g?.lat !== "object" && coordValida(lat, lng) ? { lat: redondear(lat), lng: redondear(lng) } : null;
  };
  // Distancia en km desde el local hasta un punto del GPS
  const medirGps = async (cfg, gps) => {
    if (!cfg.envio.enabled || !cfg.envio.origen) return { error: "Por ahora no hacemos envíos.", status: 400 };
    return { km: distanciaKm(cfg.envio.origen, gps), gps };
  };

  // Distancia en km desde el local hasta la dirección escrita por el cliente
  const medirEnvio = async (cfg, direccion) => {
    if (!cfg.envio.enabled || !cfg.envio.origen) return { error: "Por ahora no hacemos envíos.", status: 400 };
    let g;
    try { g = await ubicar(direccion, cfg.envio.origen); } catch { return { error: "No pudimos consultar el mapa en este momento. Probá de nuevo en un minuto.", status: 503 }; }
    if (!g) return { error: "No encontramos esa dirección en el mapa. Probá con calle, número y localidad.", status: 404 };
    return { km: distanciaKm(cfg.envio.origen, g), label: g.label, aprox: g.aprox === true };
  };
  // Tope diario de consultas al mapa por dispositivo/red (no se guarda la IP, solo un hash)
  const topeMapa = async (ip, now) => {
    if (!ip) return false;
    const key = "geo_" + todayAR(now) + "_" + createHash("sha256").update(String(ip)).digest("hex").slice(0, 32);
    return !(await takeSlot(limites, key, MAX_GEO_PER_IP_PER_DAY));
  };

  // Crea el pedido a partir de lo que mandó la tienda. Devuelve la respuesta y, si salió bien, el código del pedido.
  const crearPedido = async (body, url, context, now) => {
    const [cfg, products] = await Promise.all([loadConfig(stores), loadProducts(stores)]);
    let km = null, porGps = false;
    // Por barrio no hay nada que medir: el precio sale de la lista de barrios (lo resuelve validateOrder)
    if (body?.modo === "envio" && cfg.envio.enabled && !enviaPorBarrio(cfg.envio)) {
      const direccion = text(body.direccion, 120);
      // Sin calle y número no se gasta una consulta al mapa: el pedido no puede confirmarse igual
      if (!direccionCompleta(direccion)) return { res: json({ error: MSG_DIRECCION }, 400) };
      if (body.gps != null) {
        // El cliente midió con su ubicación: se revisa el rango y se mide desde el local
        const gps = leerGps(body.gps);
        if (!gps) return { res: json({ error: "No pudimos leer tu ubicación. Volvé a calcular el envío." }, 400) };
        const r = await medirGps(cfg, gps);
        if (r.error) return { res: json({ error: r.error }, r.status) };
        km = r.km;
        porGps = true;
      } else {
        if (await topeMapa(context.ip, now)) return { res: json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429) };
        const r = await medirEnvio(cfg, direccion);
        if (r.error) return { res: json({ error: r.error }, r.status) };
        km = r.km;
      }
    }
    const { error, value } = validateOrder(body, cfg, products, { now, mpReady: !!mp?.configured, km, porGps });
    if (error) return { res: json({ error }, 400) };

    // Tope diario por dispositivo/red (no se guarda la IP, solo un hash). Se toma el lugar ya, para que una ráfaga a la vez no
    // lo pase; si el pedido no llega a crearse, se devuelve.
    let limKey = null;
    if (context.ip) {
      limKey = "pedido_" + todayAR(now) + "_" + createHash("sha256").update(String(context.ip)).digest("hex").slice(0, 32);
      if (!(await takeSlot(limites, limKey, MAX_PER_IP_PER_DAY))) return { res: json({ error: "Ya hiciste varios pedidos hoy desde este dispositivo. Escribinos por WhatsApp." }, 429) };
    }

    await releaseExpired(stores);
    const created = await createOrder(stores, cfg, products, value, { source: "web", now: now.getTime() });
    if (created.error) {
      if (limKey) await giveSlot(limites, limKey);
      return { res: json({ error: created.error }, created.cupo ? 409 : 500) };
    }
    const { key, rec } = created;

    let pay = null;
    if (rec.pago.metodo === "mercadopago" && rec.pago.adelanto > 0) {
      try {
        const origin = (siteUrl || url.origin).replace(/\/$/, "");
        const holdUntil = now.getTime() + cfg.pago.holdMinutes * 60000;
        rec.pago.holdUntil = holdUntil; // buildPreference lo necesita para armar el vencimiento
        const pref = await mp.createPreference(buildPreference({ cfg, rec, origin, now: now.getTime() }));
        await startPayment(stores, key, rec, { holdUntil, prefId: pref.id, payUrl: pref.url });
        pay = { url: pref.url, amount: rec.pago.adelanto, minutes: cfg.pago.holdMinutes };
      } catch {
        await discardOrder(stores, key, rec); // si no se pudo armar el cobro, el cupo se libera enseguida
        if (limKey) await giveSlot(limites, limKey);
        return { res: json({ error: "No pudimos iniciar el pago. Probá de nuevo en un momento o elegí otra forma de pago." }, 502) };
      }
    }
    return { res: json({ ok: true, ref: makeRef(rec), pay, pedido: publicOrder({ rec, archived: false }, cfg) }, 201), code: rec.code };
  };

  // La respuesta a un reintento: el mismo pedido que ya se había creado (con su link de pago si todavía falta pagar).
  // Devuelve null si ese pedido ya no está activo (venció o se canceló): ahí se puede crear uno nuevo.
  const repetirPedido = async (code, now) => {
    await releaseExpired(stores);
    const found = await findOrder(stores, code);
    if (!found || found.archived) return null;
    const cfg = await loadConfig(stores);
    const p = found.rec.pago;
    const falta = p.metodo === "mercadopago" && !p.paid && p.payUrl;
    const pay = falta ? { url: p.payUrl, amount: p.adelanto, minutes: cfg.pago.holdMinutes } : null;
    return json({ ok: true, ref: makeRef(found.rec), pay, pedido: publicOrder(found, cfg) }, 201);
  };

  return async (req, context = {}) => {
    const url = new URL(req.url);
    const now = new Date();

    if (req.method === "GET") {
      const cfg = await loadConfig(stores);

      // Seguimiento de un pedido (también es la pantalla a la que se vuelve desde Mercado Pago)
      if (url.searchParams.has("pedido")) {
        const raw = url.searchParams.get("pedido");
        const ref = parseRef(raw);
        if (!ref) return json({ error: "No encontramos ese pedido." }, 404);
        await releaseExpired(stores);
        const paymentId = url.searchParams.get("payment_id") || url.searchParams.get("collection_id");
        if (paymentId && /^\d{3,20}$/.test(paymentId) && mp?.configured) {
          try {
            // Se verifica el pago contra Mercado Pago; nada de lo que venga en la URL se toma como cierto
            const pay = await mp.getPayment(paymentId);
            if (pay && pay.external_reference === raw) await applyPayment(stores, pay);
          } catch { /* si Mercado Pago no responde, se muestra el estado guardado */ }
        }
        const found = await findOrder(stores, ref.code);
        if (!found || !tokenOk(found.rec.token, ref.token)) return json({ error: "No encontramos ese pedido." }, 404);
        return json(publicOrder(found, cfg));
      }

      // Cuánto cuesta el envío a una dirección (la tienda lo muestra antes de confirmar; al pedir se vuelve a calcular)
      if (url.searchParams.has("envio")) {
        const direccion = text(url.searchParams.get("envio"), 120);
        if (cfg.envio.enabled && enviaPorBarrio(cfg.envio)) return json({ error: POR_BARRIO }, 400);
        if (!direccionCompleta(direccion)) return json({ error: MSG_DIRECCION }, 400);
        if (await topeMapa(context.ip, now)) return json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429);
        const r = await medirEnvio(cfg, direccion);
        if (r.error) return json({ error: r.error }, r.status);
        return json({ ...envioPorKm(cfg.envio, r.km), label: r.label, aprox: r.aprox });
      }

      // Lo mismo, pero con la ubicación del celular del cliente (GPS) en lugar de una dirección escrita
      if (url.searchParams.has("envioGps")) {
        const [la, ln] = String(url.searchParams.get("envioGps")).split(",");
        if (cfg.envio.enabled && enviaPorBarrio(cfg.envio)) return json({ error: POR_BARRIO }, 400);
        const gps = leerGps({ lat: la, lng: ln });
        if (!gps) return json({ error: "No pudimos leer tu ubicación. Escribí la dirección de entrega." }, 400);
        if (await topeMapa(context.ip, now)) return json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429);
        const r = await medirGps(cfg, gps);
        if (r.error) return json({ error: r.error }, r.status);
        const label = await dirDeCoord(gps.lat, gps.lng);
        return json({ ...envioPorKm(cfg.envio, r.km), label, gps });
      }

      const products = await loadProducts(stores);
      if (url.searchParams.has("config")) return json(publicConfig(cfg, products, mp, now));

      // Lo que queda libre en un día (franjas y productos con cupo). Sin datos de nadie.
      if (url.searchParams.has("dia")) {
        const date = url.searchParams.get("dia");
        if (!isDateKey(date)) return json({ error: "Fecha inválida." }, 400);
        await releaseExpired(stores);
        return json(remaining(cfg, products, await readLedger(stores, date), date));
      }
      return json({ error: "No encontrado." }, 404);
    }

    if (req.method === "POST") {
      const { body, error: bad } = await readJson(req, 16000);
      if (bad) return bad;

      const clave = claveIntento(body);
      if (!clave) return (await crearPedido(body, url, context, now)).res;

      let intento = await tomarIntento(limites, clave, now.getTime());
      if (intento.code) {
        const repetido = await repetirPedido(intento.code, now);
        if (repetido) return repetido;
        await soltarIntento(limites, clave);
        intento = await tomarIntento(limites, clave, now.getTime());
      }
      if (!intento.tomado) return json({ error: "Tu pedido se está procesando. Esperá unos segundos y volvé a tocar el botón." }, 503);

      let r;
      try {
        r = await crearPedido(body, url, context, now);
      } finally {
        // Solo queda anotado si el pedido se creó; si algo falló, el cliente puede volver a probar
        if (r?.code) await anotarIntento(limites, clave, r.code, now.getTime());
        else await soltarIntento(limites, clave);
      }
      return r.res;
    }

    return json({ error: "Método no permitido." }, 405);
  };
}
