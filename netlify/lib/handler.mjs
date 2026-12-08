// API pública: /api/pedidos  (la tienda). Nunca devuelve datos de otros clientes.
import { createHash } from "node:crypto";
import {
  MSG_DIRECCION, direccionCompleta, distanciaKm, envioMaxKm, isDateKey, kmTxt, metodosActivos, modosActivos, orderDays, remaining, text, todayAR, tramoPara, validateOrder,
} from "../../public/shared/rules.mjs";
import { json, readJson } from "./http.mjs";
import { createOrder, discardOrder, findOrder, loadConfig, loadProducts, readLedger, tokenOk } from "./data.mjs";
import { buscarDireccionGuardada, coordValida, direccionDeCoordenadas, redondear } from "./geo.mjs";
import { GRACE_MINUTES, addHold, applyPayment, buildPreference, makeRef, parseRef, releaseExpired } from "./mp.mjs";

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
      metodo: p.metodo, adelanto: p.adelanto, pagado: p.pagado || 0, saldo: Math.max(0, rec.total - (p.pagado || 0)), paid: p.paid,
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
  const { pedidos, limites } = stores;
  const ubicar = geo || ((q, bias) => buscarDireccionGuardada(stores, q, { bias, siteUrl }));

  const dirDeCoord = reverse || ((lat, lng) => direccionDeCoordenadas(stores, lat, lng, { siteUrl }));

  // Coordenadas que manda el navegador (GPS): se revisan siempre, nunca se confía en ellas tal cual
  const leerGps = (g) => {
    const lat = Number(g?.lat), lng = Number(g?.lng);
    return typeof g?.lat !== "object" && coordValida(lat, lng) ? { lat: redondear(lat), lng: redondear(lng) } : null;
  };
  // Distancia en km desde el local hasta un punto del GPS
  const medirGps = async (cfg, gps) => {
    if (cfg.envio.enabled && cfg.envio.metodo === "barrios") return { error: POR_BARRIO, status: 400 };
    if (!cfg.envio.enabled || !cfg.envio.origen) return { error: "Por ahora no hacemos envíos.", status: 400 };
    return { km: distanciaKm(cfg.envio.origen, gps), gps };
  };

  // Distancia en km desde el local hasta la dirección escrita por el cliente
  const medirEnvio = async (cfg, direccion) => {
    if (cfg.envio.enabled && cfg.envio.metodo === "barrios") return { error: POR_BARRIO, status: 400 };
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
    const usados = Number(await limites.get(key, { type: "json" })) || 0;
    if (usados >= MAX_GEO_PER_IP_PER_DAY) return true;
    await limites.setJSON(key, usados + 1);
    return false;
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
        if (cfg.envio.enabled && cfg.envio.metodo === "barrios") return json({ error: POR_BARRIO }, 400);
        if (!direccionCompleta(direccion)) return json({ error: MSG_DIRECCION }, 400);
        if (await topeMapa(context.ip, now)) return json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429);
        const r = await medirEnvio(cfg, direccion);
        if (r.error) return json({ error: r.error }, r.status);
        const t = tramoPara(cfg.envio, r.km);
        return json({ km: r.km, kmTxt: kmTxt(r.km), label: r.label, aprox: r.aprox, fuera: !t, maxKm: envioMaxKm(cfg.envio), maxKmTxt: kmTxt(envioMaxKm(cfg.envio)), precio: t ? t.precio : null });
      }

      // Lo mismo, pero con la ubicación del celular del cliente (GPS) en lugar de una dirección escrita
      if (url.searchParams.has("envioGps")) {
        const [la, ln] = String(url.searchParams.get("envioGps")).split(",");
        if (cfg.envio.enabled && cfg.envio.metodo === "barrios") return json({ error: POR_BARRIO }, 400);
        const gps = leerGps({ lat: la, lng: ln });
        if (!gps) return json({ error: "No pudimos leer tu ubicación. Escribí la dirección de entrega." }, 400);
        if (await topeMapa(context.ip, now)) return json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429);
        const r = await medirGps(cfg, gps);
        if (r.error) return json({ error: r.error }, r.status);
        const t = tramoPara(cfg.envio, r.km);
        const label = await dirDeCoord(gps.lat, gps.lng);
        return json({ km: r.km, kmTxt: kmTxt(r.km), label, gps, fuera: !t, maxKm: envioMaxKm(cfg.envio), maxKmTxt: kmTxt(envioMaxKm(cfg.envio)), precio: t ? t.precio : null });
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
      const [cfg, products] = await Promise.all([loadConfig(stores), loadProducts(stores)]);
      let km = null, porGps = false;
      // Por barrio no hay nada que medir: el precio sale de la lista de barrios (lo resuelve validateOrder)
      if (body?.modo === "envio" && cfg.envio.enabled && cfg.envio.metodo !== "barrios") {
        const direccion = text(body.direccion, 120);
        // Sin calle y número no se gasta una consulta al mapa: el pedido no puede confirmarse igual
        if (!direccionCompleta(direccion)) return json({ error: MSG_DIRECCION }, 400);
        if (body.gps != null) {
          // El cliente midió con su ubicación: se revisa el rango y se mide desde el local
          const gps = leerGps(body.gps);
          if (!gps) return json({ error: "No pudimos leer tu ubicación. Volvé a calcular el envío." }, 400);
          if (direccion.length >= 5) {
            const r = await medirGps(cfg, gps);
            if (r.error) return json({ error: r.error }, r.status);
            km = r.km;
            porGps = true;
          }
        } else if (direccion.length >= 5) {
          if (await topeMapa(context.ip, now)) return json({ error: "Hiciste muchas consultas hoy. Escribinos por WhatsApp." }, 429);
          const r = await medirEnvio(cfg, direccion);
          if (r.error) return json({ error: r.error }, r.status);
          km = r.km;
        }
      }
      const { error, value } = validateOrder(body, cfg, products, { now, mpReady: !!mp?.configured, km, porGps });
      if (error) return json({ error }, 400);

      // Tope diario por dispositivo/red (no se guarda la IP, solo un hash)
      let limKey = null;
      let usados = 0;
      if (context.ip) {
        limKey = "pedido_" + todayAR(now) + "_" + createHash("sha256").update(String(context.ip)).digest("hex").slice(0, 32);
        usados = Number(await limites.get(limKey, { type: "json" })) || 0;
        if (usados >= MAX_PER_IP_PER_DAY) return json({ error: "Ya hiciste varios pedidos hoy desde este dispositivo. Escribinos por WhatsApp." }, 429);
      }

      await releaseExpired(stores);
      const created = await createOrder(stores, cfg, products, value, { source: "web", now: now.getTime() });
      if (created.error) return json({ error: created.error }, created.cupo ? 409 : 500);
      const { key, rec } = created;

      let pay = null;
      if (rec.pago.metodo === "mercadopago" && rec.pago.adelanto > 0) {
        try {
          const origin = (siteUrl || url.origin).replace(/\/$/, "");
          rec.pago.holdUntil = now.getTime() + cfg.pago.holdMinutes * 60000;
          const pref = await mp.createPreference(buildPreference({ cfg, rec, origin, now: now.getTime() }));
          rec.pago.prefId = pref.id;
          rec.pago.payUrl = pref.url;
          await pedidos.setJSON(key, rec);
          await addHold(stores, rec.code, rec.pago.holdUntil);
          pay = { url: pref.url, amount: rec.pago.adelanto, minutes: cfg.pago.holdMinutes };
        } catch {
          await discardOrder(stores, key, rec); // si no se pudo armar el cobro, el cupo se libera enseguida
          return json({ error: "No pudimos iniciar el pago. Probá de nuevo en un momento o elegí otra forma de pago." }, 502);
        }
      }
      if (limKey) await limites.setJSON(limKey, usados + 1);
      return json({ ok: true, ref: makeRef(rec), pay, pedido: publicOrder({ rec, archived: false }, cfg) }, 201);
    }

    return json({ error: "Método no permitido." }, 405);
  };
}
