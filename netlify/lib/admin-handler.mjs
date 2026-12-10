// API del panel: /api/admin/*  (solo con sesión iniciada, salvo login).
import {
  STATUSES, addDays, dayClosed, distanciaKm, envioPorKm, franjasQueAplican, isDateKey, normalizeConfig, normalizeProduct, text, todayAR, validateOrder, ID_RE,
} from "../../public/shared/rules.mjs";
import { buscarDireccionGuardada, coordValida, direccionDeCoordenadas, redondear } from "./geo.mjs";
import { json, readJson } from "../../core/http.mjs";
import {
  GLOBAL_2FA, checkPassword, claimStep, clearCookie, clearFails, deletePending, deleteTwoFa, hasSession, loadPending, loadTwoFa, lockState, makeCookie,
  MAX_FAILS, panelEnabled, refundAttempt, reserveAttempt, savePending, saveTwoFa,
} from "../../core/auth.mjs";
import { newSecret, otpauthUrl, verifyCode } from "../../core/totp.mjs";
import {
  buildClients, cancelOrder, configVersion, createOrder, findOrder, loadConfig, loadProducts, readLedger, readRange,
  rescheduleOrder, saveClientNote, saveConfig, updateOrder, updateProducts, CODE_RE,
} from "./data.mjs";
import { computeMetrics, pagosPendientes } from "./metrics.mjs";
import { dismissOrphan, listOrphans, releaseExpired, removeHold } from "./mp.mjs";
import { CALLBACK_PATH, deleteConnection, startConnect } from "../../core/mp-oauth.mjs";
import { MAIL_ERRORS } from "../../core/mail.mjs";
import { buildReminderEmail, pedidosDe } from "./reminders.mjs";
import { deleteFoto, saveFoto } from "../../core/fotos.mjs";

export const CSRF_HEADER = "pedidos";
const ESTADOS_PANEL = STATUSES.filter((s) => s !== "cancelado"); // cancelar es una acción aparte (libera el cupo)

export function createAdminHandler(stores, { adminToken = "", sessionSecret = "", mp = null, oauth = null, mailer = null, siteUrl = "", geo = null, reverse = null, twoFactorOff = false } = {}) {
  const ubicar = geo || ((q, bias) => buscarDireccionGuardada(stores, q, { bias, siteUrl }));
  const dirDeCoord = reverse || ((lat, lng) => direccionDeCoordenadas(stores, lat, lng, { siteUrl }));
  const { limites } = stores;

  return async (req, context = {}) => {
    const url = new URL(req.url);
    const route = url.pathname.replace(/^\/api\/admin\/?/, "").replace(/\/$/, "");
    const m = req.method;
    const now = new Date();
    // Segundo paso: ADMIN_2FA=off en Netlify lo apaga (para no quedarse afuera si se pierde el celular)
    const guardado = await loadTwoFa(stores);
    const twofa = twoFactorOff ? null : guardado;
    const epoch = twofa ? String(twofa.since || 1) : "";

    // ---------- Login (único endpoint sin sesión) ----------
    if (route === "login" && m === "POST") {
      if (req.headers.get("x-requested-with") !== CSRF_HEADER) return json({ error: "Pedido no permitido." }, 403);
      const lock = await lockState(limites, context.ip);
      if (lock.locked) {
        return json({ error: "Demasiados intentos. Probá de nuevo más tarde.", retryAfter: lock.retryAfter }, 429, { "retry-after": String(lock.retryAfter) });
      }
      const { body, error: bad } = await readJson(req, 500);
      if (bad) return bad;
      // El intento se reserva ANTES de mirar la clave y en un solo paso: si llegan cientos de pedidos juntos, solo se evalúan los permitidos
      const intento = await reserveAttempt(limites, context.ip);
      if (intento.locked) {
        return json({ error: "Demasiados intentos. Probá de nuevo más tarde.", retryAfter: intento.retryAfter }, 429, { "retry-after": String(intento.retryAfter) });
      }
      const aviso = () => {
        const left = MAX_FAILS - (intento.fails % MAX_FAILS);
        return left <= 2 ? { warn: `Te quedan ${left} intentos antes de un bloqueo temporal.` } : {};
      };
      if (!checkPassword(adminToken, typeof body?.password === "string" ? body.password : "")) {
        return json({ error: "Clave incorrecta.", ...aviso() }, 401);
      }
      if (twofa) {
        // Clave bien, falta el código de la app: ese paso no es un error, no cuenta como intento fallido
        const code = typeof body?.code === "string" ? body.code : "";
        if (!code.trim()) {
          await refundAttempt(limites, context.ip, intento);
          return json({ need2fa: true, error: "Ingresá el código de tu app autenticadora." }, 401);
        }
        const global = await reserveAttempt(limites, GLOBAL_2FA);
        if (global.locked) {
          await refundAttempt(limites, context.ip, intento);
          return json({ error: "Demasiados códigos incorrectos. Probá de nuevo más tarde.", retryAfter: global.retryAfter }, 429, { "retry-after": String(global.retryAfter) });
        }
        const step = verifyCode(twofa.secret, code, { now: now.getTime(), lastStep: twofa.lastStep ?? -1 });
        if (step === null) return json({ need2fa: true, error: "Código incorrecto.", ...aviso() }, 401);
        // Cada código sirve una sola vez, también si llegan dos ingresos a la vez con el mismo
        if (!(await claimStep(stores, step))) return json({ need2fa: true, error: "Ese código ya se usó. Esperá a que la app muestre el siguiente." }, 401);
        await clearFails(limites, GLOBAL_2FA);
      }
      await clearFails(limites, context.ip);
      return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), epoch) });
    }

    if (route === "logout" && m === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

    // ---------- Todo lo demás exige sesión ----------
    if (!panelEnabled(adminToken) || !hasSession(req, adminToken, sessionSecret, now.getTime(), epoch)) return json({ error: "No autorizado." }, 401);
    // Los cambios exigen un encabezado propio: bloquea pedidos armados desde otros sitios (CSRF)
    if (m !== "GET" && req.headers.get("x-requested-with") !== CSRF_HEADER) return json({ error: "Pedido no permitido." }, 403);

    // ---------- Segundo paso (app autenticadora) ----------
    if (route.startsWith("2fa")) {
      // Algunos pedidos (como "iniciar") viajan sin cuerpo: se acepta vacío, pero nunca un JSON roto ni uno grande
      let b = {};
      if (m !== "GET") {
        const raw = await req.text();
        if (raw.length > 300) return json({ error: "Datos inválidos." }, 413);
        if (raw.trim()) { try { b = JSON.parse(raw); } catch { return json({ error: "Datos inválidos." }, 400); } }
      }
      if (route === "2fa" && m === "GET") return json({ activo: !!guardado, apagado: !!(guardado && twoFactorOff) });
      if (m !== "POST") return json({ error: "No encontrado." }, 404);
      const salon = (await loadConfig(stores)).salon;
      // Pedir o confirmar un código vale solo con la sesión; sacarlo exige además un código bueno y cuenta como intento
      if (route === "2fa-iniciar") {
        if (guardado) return json({ error: "El segundo paso ya está activado." }, 400);
        const secret = newSecret();
        await savePending(stores, secret, now.getTime());
        return json({ ok: true, secret, uri: otpauthUrl(secret, "panel", salon || "Pedidos") });
      }
      const code = typeof b?.code === "string" ? b.code : "";
      if (route === "2fa-activar") {
        if (guardado) return json({ error: "El segundo paso ya está activado." }, 400);
        const pend = await loadPending(stores, now.getTime());
        if (!pend) return json({ error: "Pasaron más de 10 minutos. Empezá de nuevo." }, 400);
        const step = verifyCode(pend.secret, code, { now: now.getTime() });
        if (step === null) return json({ error: "Ese código no coincide. Revisá que la app muestre el de este negocio y probá con el siguiente." }, 400);
        const nuevo = { secret: pend.secret, lastStep: step, since: now.getTime() };
        await saveTwoFa(stores, nuevo);
        await deletePending(stores);
        // Las sesiones abiertas antes dejan de valer; esta sigue abierta con una cookie nueva
        return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), String(nuevo.since)) });
      }
      if (route === "2fa-desactivar") {
        if (!guardado) return json({ error: "El segundo paso no está activado." }, 400);
        const porIp = await reserveAttempt(limites, context.ip);
        if (porIp.locked) return json({ error: "Demasiados intentos. Probá de nuevo más tarde." }, 429);
        const global = await reserveAttempt(limites, GLOBAL_2FA);
        if (global.locked) {
          await refundAttempt(limites, context.ip, porIp);
          return json({ error: "Demasiados intentos. Probá de nuevo más tarde." }, 429);
        }
        const step = verifyCode(guardado.secret, code, { now: now.getTime(), lastStep: guardado.lastStep ?? -1 });
        if (step === null) return json({ error: "Código incorrecto." }, 400); // los dos intentos quedan contados
        await deleteTwoFa(stores);
        await clearFails(limites, GLOBAL_2FA);
        await clearFails(limites, context.ip);
        return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), "") });
      }
      return json({ error: "No encontrado." }, 404);
    }

    // Fotos: el cuerpo es la imagen, no JSON
    if (route === "foto" && m === "POST") {
      const r = await saveFoto(stores, req);
      return r.error ? json({ error: r.error }, r.status) : json({ ok: true, id: r.id }, 201);
    }

    const [cfg, products] = await Promise.all([loadConfig(stores), loadProducts(stores)]);
    const hoy = todayAR(now);
    const body = async (max = 2000) => readJson(req, max);

    if (route === "me" && m === "GET") return json({ ok: true, salon: cfg.salon });

    // ---------- Resumen de inicio ----------
    if (route === "resumen" && m === "GET") {
      await releaseExpired(stores);
      const records = await readRange(stores, addDays(hoy, -90));
      const manana = addDays(hoy, 1);
      return json({
        hoy,
        salon: cfg.salon,
        abierto: cfg.abierto,
        waNumber: cfg.waNumber,
        pedidosHoy: pedidosDe(records, hoy).concat(records.filter((r) => !r.archived && r.date === hoy && r.status === "entregado")),
        pedidosManana: pedidosDe(records, manana),
        manana,
        proximos7: records.filter((r) => !r.archived && r.date > hoy && r.date <= addDays(hoy, 7) && r.status !== "cancelado").length,
        pagosPendientes: pagosPendientes(records),
        // Pedidos de días que ya pasaron y siguen sin cerrar (entregado / no retiró)
        sinCerrar: records.filter((r) => !r.archived && r.date < hoy && ["confirmado", "listo", "pendiente"].includes(r.status)),
        metricas: computeMetrics(records, 30, now),
        pagosSinPedido: await listOrphans(stores),
      });
    }

    // ---------- Pedidos de un rango de fechas ----------
    if (route === "pedidos" && m === "GET") {
      await releaseExpired(stores);
      const desde = isDateKey(url.searchParams.get("desde")) ? url.searchParams.get("desde") : hoy;
      const hasta = isDateKey(url.searchParams.get("hasta")) ? url.searchParams.get("hasta") : addDays(hoy, cfg.daysAhead);
      if (hasta < desde || hasta > addDays(desde, 120)) return json({ error: "Rango de fechas inválido." }, 400);
      const rows = await readRange(stores, desde, hasta, { archived: url.searchParams.get("cancelados") === "1" });
      return json({ hoy, desde, hasta, config: cfg, productos: products, pedidos: rows });
    }

    // ---------- Buscar un pedido por código ----------
    if (route === "buscar" && m === "GET") {
      const code = String(url.searchParams.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const found = CODE_RE.test(code) ? await findOrder(stores, code) : null;
      if (!found) return json({ error: "No encontramos un pedido con ese código." }, 404);
      return json({ pedido: { key: found.key, ...found.rec, ...(found.archived ? { archived: true } : {}) } });
    }

    // ---------- Acciones sobre un pedido ----------
    if (route === "pedido" && m === "POST") {
      const { body: b, error: bad } = await body(1500);
      if (bad) return bad;
      const found = await findOrder(stores, String(b?.code || ""));
      if (!found) return json({ error: "Ese pedido ya no existe." }, 404);
      if (found.archived) return json({ error: "Ese pedido está cancelado." }, 400);
      const { key, rec } = found;
      // Estas cuatro acciones releen el pedido y no pisan lo que haya entrado en el medio (por ejemplo, un pago de Mercado Pago)
      const mutar = async (fn, despues) => {
        const r = await updateOrder(stores, rec.code, fn);
        if (r.error) return json({ error: r.error }, r.status);
        if (despues) await despues(r.rec);
        return json({ ok: true, pedido: { key: r.key, ...r.rec } });
      };

      switch (b.action) {
        case "estado": {
          if (!ESTADOS_PANEL.includes(b.estado)) return json({ error: "Estado inválido." }, 400);
          return mutar((r) => {
            if ((b.estado === "entregado" || b.estado === "no_retiro") && r.date > hoy) return { error: "Todavía no llegó el día de este pedido.", status: 400 };
            r.status = b.estado;
            if (b.estado === "entregado" && b.cobrado === true) r.pago = { ...r.pago, pagado: r.total, paidAt: r.pago.paidAt || now.getTime() };
          }, async (r) => { if (b.estado !== "pendiente") await removeHold(stores, r.code); }); // ya no hay que liberarlo solo
        }
        case "pago": {
          // Quien administra registra lo cobrado: la seña/adelanto, el total o nada
          if (!["nada", "adelanto", "total"].includes(b.monto)) return json({ error: "Monto inválido." }, 400);
          return mutar((r) => {
            const p = r.pago;
            if (b.monto === "nada") r.pago = { ...p, pagado: 0, paid: p.adelanto === 0, paidAt: null, review: null };
            else if (b.monto === "adelanto") r.pago = { ...p, pagado: Math.max(p.pagado || 0, p.adelanto), paid: true, paidAt: now.getTime(), review: null };
            else r.pago = { ...p, pagado: r.total, paid: true, paidAt: now.getTime(), review: null };
            if (r.pago.paid && r.status === "pendiente") r.status = "confirmado";
          }, async (r) => { if (r.pago.paid) await removeHold(stores, r.code); });
        }
        case "avisado": {
          // Quien administra mandó (o desmarca) un mensaje por WhatsApp: se guarda para no repetirlo
          if (!["confirmado", "listo", "recordatorio", "pago", "encamino"].includes(b.tipo)) return json({ error: "Aviso inválido." }, 400);
          return mutar((r) => { r.avisos = { ...r.avisos, [b.tipo]: b.done === false ? null : now.getTime() }; });
        }
        case "nota": {
          const nota = String(b.nota ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, 500);
          return mutar((r) => { r.notaInterna = nota; });
        }
        case "cancelar": {
          const c = await cancelOrder(stores, rec.code, "panel", now.getTime());
          return c.error ? json({ error: c.error }, c.status) : json({ ok: true });
        }
        case "reprogramar": {
          if (rec.pago.metodo === "mercadopago" && rec.status === "pendiente" && !rec.pago.paid) {
            return json({ error: "Este pedido está esperando el pago. Esperá el pago o cancelalo." }, 400);
          }
          const date = String(b.date || "");
          if (!isDateKey(date) || date < hoy || dayClosed(cfg, date)) return json({ error: "Esa fecha no está disponible." }, 400);
          const f = franjasQueAplican(cfg, date, rec.modo).find((x) => x.id === b.franja);
          if (!f) return json({ error: "Elegí una franja horaria de ese día." }, 400);
          if (date === rec.date && f.id === rec.franja.id) return json({ error: "Elegí una fecha o franja distinta a la actual." }, 400);
          // Las mismas comprobaciones se repiten sobre el pedido tal como está al momento de mover (otro clic o un pago pudo cambiarlo)
          const check = (cur) => {
            if (cur.pago.metodo === "mercadopago" && cur.status === "pendiente" && !cur.pago.paid) return { error: "Este pedido está esperando el pago. Esperá el pago o cancelalo.", status: 400 };
            if (date === cur.date && f.id === cur.franja.id) return { error: "Elegí una fecha o franja distinta a la actual.", status: 400 };
          };
          const r = await rescheduleOrder(stores, cfg, products, rec.code, { date, franja: { id: f.id, desde: f.desde, hasta: f.hasta } }, { force: b.forzar === true, check });
          if (r.error) return json({ error: r.error, puedeForzar: !!r.cupo }, r.status ?? 409);
          return json({ ok: true, pedido: { key: r.key, ...r.rec } });
        }
        default:
          return json({ error: "Acción inválida." }, 400);
      }
    }

    // ---------- Pedido cargado a mano (por WhatsApp, teléfono o en el local) ----------
    if (route === "pedido-nuevo" && m === "POST") {
      const { body: b, error: bad } = await body(16000);
      if (bad) return bad;
      const kmManual = b.modo === "envio" && b.km != null && b.km !== "" ? Number(b.km) : null;
      const { error, value } = validateOrder({ ...b, website: "" }, cfg, products, { now, manual: true, km: Number.isFinite(kmManual) ? kmManual : null });
      if (error) return json({ error }, 400);
      const pagado = b.pagado === "total" ? value.total : Math.max(0, Math.min(value.total, Math.round(Number(b.pagado) || 0)));
      const r = await createOrder(stores, cfg, products, value, { source: "manual", now: now.getTime(), force: b.forzar === true, pagado });
      if (r.error) return json({ error: r.error, puedeForzar: !!r.cupo }, r.cupo ? 409 : 500);
      return json({ ok: true, pedido: { key: r.key, ...r.rec } }, 201);
    }

    // ---------- Mapa: ubicar el local y medir la distancia de un pedido cargado a mano ----------
    if ((route === "geocodificar" || route === "envio-calcular") && m === "POST") {
      const { body: b, error: bad } = await body(500);
      if (bad) return bad;
      // Ubicar el local con el GPS (solo para «geocodificar»): llegan las coordenadas y se devuelve la dirección
      if (route === "geocodificar" && b?.lat != null) {
        const lat = Number(b.lat), lng = Number(b.lng);
        if (typeof b.lat === "object" || !coordValida(lat, lng)) return json({ error: "La ubicación no parece estar en Argentina. Probá de nuevo o escribí la dirección." }, 400);
        const [la, ln] = [redondear(lat), redondear(lng)];
        return json({ ok: true, lat: la, lng: ln, label: await dirDeCoord(la, ln) });
      }
      const direccion = text(b?.direccion, 160);
      if (direccion.length < 5) return json({ error: "Escribí la dirección (calle, número y localidad)." }, 400);
      if (route === "envio-calcular" && !cfg.envio.origen) return json({ error: "Primero ubicá tu local en Ajustes → Envío." }, 400);
      let g;
      try { g = await ubicar(direccion, route === "envio-calcular" ? cfg.envio.origen : null); } catch { return json({ error: "No pudimos consultar el mapa en este momento. Probá de nuevo en un minuto." }, 503); }
      if (!g) return json({ error: "No encontramos esa dirección en el mapa. Probá con calle, número y localidad." }, 404);
      if (route === "geocodificar") return json({ ok: true, lat: g.lat, lng: g.lng, label: g.label, aprox: g.aprox === true });
      return json({ ok: true, ...envioPorKm(cfg.envio, distanciaKm(cfg.envio.origen, g)), label: g.label, aprox: g.aprox === true });
    }

    // ---------- Cupos de un día (para ver cuánto queda) ----------
    if (route === "cupos" && m === "GET") {
      const date = url.searchParams.get("dia");
      if (!isDateKey(date)) return json({ error: "Fecha inválida." }, 400);
      return json({ date, ledger: await readLedger(stores, date) });
    }

    // ---------- Productos ----------
    if (route === "productos" && m === "GET") return json({ productos: products, hoy });
    if (route === "producto" && m === "POST") {
      const { body: b, error: bad } = await body(8000);
      if (bad) return bad;
      const { product, errors } = normalizeProduct(b, { strict: true });
      if (errors.length) return json({ error: errors[0], errors }, 400);
      let fotoVieja = "";
      const r = await updateProducts(stores, (list) => {
        fotoVieja = "";
        const i = list.findIndex((p) => p.id === b?.id);
        if (i >= 0) {
          if (list[i].foto && list[i].foto !== product.foto) fotoVieja = list[i].foto;
          list[i] = { ...product };
        } else {
          if (list.length >= 300) return { error: "Llegaste al máximo de 300 productos.", status: 400 };
          list.push({ ...product, orden: list.reduce((mx, p) => Math.max(mx, p.orden), 0) + 1 });
        }
      }, now);
      if (r.error) return json({ error: r.error }, r.status);
      if (fotoVieja) await deleteFoto(stores, fotoVieja); // recién con el producto ya guardado
      return json({ ok: true, producto: r.list.find((p) => p.id === product.id), productos: r.list });
    }
    if (route === "producto-borrar" && m === "POST") {
      const { body: b, error: bad } = await body(300);
      if (bad) return bad;
      let foto = "";
      const r = await updateProducts(stores, (list) => {
        const i = list.findIndex((x) => x.id === b?.id);
        if (i < 0) return { error: "Ese producto ya no existe.", status: 404 };
        foto = list[i].foto;
        list.splice(i, 1);
      }, now);
      if (r.error) return json({ error: r.error }, r.status);
      await deleteFoto(stores, foto);
      return json({ ok: true, productos: r.list });
    }
    if (route === "producto-agotado" && m === "POST") {
      // "Agotado hoy" (o cualquier día): se deja de ofrecer ese día sin tocar el resto
      const { body: b, error: bad } = await body(300);
      if (bad) return bad;
      const date = String(b?.date || "");
      const r = await updateProducts(stores, (list) => {
        const p = list.find((x) => x.id === b?.id);
        if (!p) return { error: "Ese producto ya no existe.", status: 404 };
        if (!isDateKey(date) || date < hoy) return { error: "Fecha inválida.", status: 400 };
        p.agotado = b.agotado === false ? p.agotado.filter((d) => d !== date) : [...new Set([...p.agotado, date])];
      }, now);
      return r.error ? json({ error: r.error }, r.status) : json({ ok: true, productos: r.list });
    }
    if (route === "productos-orden" && m === "POST") {
      const { body: b, error: bad } = await body(8000);
      if (bad) return bad;
      const ids = Array.isArray(b?.ids) ? b.ids.map(String).filter((x) => ID_RE.test(x)) : [];
      const pos = new Map(ids.map((id, i) => [id, i + 1]));
      const r = await updateProducts(stores, (list) => { for (const p of list) p.orden = pos.get(p.id) ?? ids.length + 1 + p.orden; }, now);
      return r.error ? json({ error: r.error }, r.status) : json({ ok: true, productos: r.list });
    }

    // ---------- Clientes ----------
    if (route === "clientes" && m === "GET") return json({ clientes: await buildClients(stores, now) });
    if (route === "cliente-nota" && m === "POST") {
      const { body: b, error: bad } = await body(1000);
      if (bad) return bad;
      const key = String(b?.key || "");
      if (!/^\+?\d{6,20}$/.test(key)) return json({ error: "Cliente inválido." }, 400);
      const note = String(b?.notes ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500);
      if (!(await saveClientNote(stores, key, note))) return json({ error: "Hay mucha actividad en este momento. Probá de nuevo en unos segundos." }, 409);
      return json({ ok: true });
    }

    // ---------- Métricas ----------
    if (route === "metricas" && m === "GET") {
      const dias = [7, 30, 90].includes(Number(url.searchParams.get("dias"))) ? Number(url.searchParams.get("dias")) : 30;
      const records = await readRange(stores, addDays(hoy, -365), hoy);
      return json({ metricas: computeMetrics(records, dias, now) });
    }

    // ---------- Ajustes ----------
    const origin = (siteUrl || url.origin).replace(/\/$/, "");
    const mpInfo = {
      configured: !!mp?.configured,
      source: mp?.source ?? (mp?.configured ? "token" : null), // "oauth" = cuenta conectada · "token" = clave cargada en Netlify
      userId: mp?.userId || "",
      needsReconnect: !!mp?.needsReconnect,
      webhookUrl: origin + "/api/mp/webhook",
      oauth: { available: !!oauth?.configured, redirectUri: origin + CALLBACK_PATH },
    };
    const mailInfo = { configured: !!mailer?.configured };
    if (route === "mp-conectar" && m === "POST") {
      if (!oauth?.configured) return json({ error: "Falta cargar MP_CLIENT_ID y MP_CLIENT_SECRET en Netlify." }, 400);
      return json({ url: await startConnect(stores, oauth, origin + CALLBACK_PATH) });
    }
    if (route === "mp-desconectar" && m === "POST") {
      await deleteConnection(stores);
      return json({ ok: true });
    }
    if (route === "config" && m === "GET") return json({ config: cfg, mp: mpInfo, mail: mailInfo, hoy, version: await configVersion(stores) });
    if (route === "config" && m === "PUT") {
      const { body: b, error: bad } = await body(20000);
      if (bad) return bad;
      const { config, errors } = normalizeConfig(b, { strict: true, now });
      if (errors.length) return json({ error: errors[0], errors }, 400);
      if (config.pago.mp.enabled && !mp?.configured) {
        return json({ error: "Mercado Pago todavía no está conectado: conectá tu cuenta desde Ajustes." }, 400);
      }
      // La pantalla manda la "versión" que tenía al abrir los Ajustes: si alguien guardó otra cosa en el medio, no se pisa en silencio
      const version = req.headers.get("x-version");
      const r = await saveConfig(stores, config, version ? { version } : {});
      if (!r.ok) return json({ error: "Los Ajustes cambiaron desde que abriste esta pantalla (los guardó otra persona o desde otra pestaña). Recargá la página y volvé a hacer tu cambio." }, 409);
      return json({ ok: true, config, mp: mpInfo, mail: mailInfo, version: r.version });
    }
    if (route === "recordatorio-prueba" && m === "POST") {
      if (!mailer?.configured) return json({ error: MAIL_ERRORS.sin_clave }, 400);
      if (!cfg.reminders.email) return json({ error: "Guardá primero el correo del aviso diario." }, 400);
      const date = addDays(hoy, 1);
      const lista = pedidosDe(await readRange(stores, date, date, { archived: false }), date);
      try {
        await mailer.send({ to: cfg.reminders.email, ...buildReminderEmail({ cfg, date, pedidos: lista, panelUrl: origin + "/admin/#/produccion", prueba: true }) });
      } catch (e) {
        return json({ error: MAIL_ERRORS[e.code] || MAIL_ERRORS.envio }, 502);
      }
      return json({ ok: true, to: cfg.reminders.email });
    }
    if (route === "pago-huerfano" && m === "POST") {
      const { body: b, error: bad } = await body(300);
      if (bad) return bad;
      if (!/^\d{3,20}$/.test(String(b?.paymentId ?? ""))) return json({ error: "Pago inválido." }, 400);
      await dismissOrphan(stores, String(b.paymentId));
      return json({ ok: true });
    }

    return json({ error: "No encontrado." }, 404);
  };
}
