// Ajustes: tienda abierta/cerrada, días y horarios, retiro y envío, cobros, condiciones y aviso diario.
import { PAGAR_EFECTIVO, TIPO_PEDIDO, money } from "../../../shared/rules.mjs";
import { mensajeUbicacion, medirUbicacion, metros } from "../../../shared/ubicacion.mjs";
import { api } from "../api.js";
import { DN, fechaLarga, h, toast, fill } from "../ui.js";

const MP_AVISOS = {
  ok: ["Cuenta de Mercado Pago conectada. Ahora tildá «Mercado Pago» en Cobros y tocá Guardar cambios", false],
  cancelado: ["Cancelaste la conexión con Mercado Pago", true],
  estado: ["El enlace de conexión venció. Probá de nuevo", true],
  error: ["No pudimos conectar Mercado Pago. Probá de nuevo", true],
};
// Solo se viaja a Mercado Pago (nunca a otro sitio, aunque la respuesta dijera otra cosa)
const urlAuthMp = (u) => { try { return /^auth\.mercadopago\.com(\.ar)?$/.test(new URL(u).hostname) ? u : null; } catch { return null; } };
const SEMANA = [1, 2, 3, 4, 5, 6, 0];

export async function render(root, ctx) {
  const { config: cfg, mp, mail, hoy, version } = await api.getConfig();
  const volvio = new URLSearchParams(location.search).get("mp");
  if (volvio && MP_AVISOS[volvio]) {
    toast(...MP_AVISOS[volvio]);
    history.replaceState(null, "", location.pathname + location.hash);
  }
  const d = structuredClone(cfg);
  const dos = await api.dosPasos().catch(() => null); // si falla, la sección de seguridad se oculta y el resto sigue andando

  // Piezas de formulario atadas a un objeto
  const campo = (label, input, ayuda) => h("label", { class: "field" }, h("span", { text: label }), input, ayuda ? h("small", { text: ayuda }) : null);
  const txt = (o, k, extra = {}) => h("input", { value: o[k] ?? "", oninput: (e) => (o[k] = e.target.value), ...extra });
  const num = (o, k, extra = {}) => h("input", { type: "number", inputmode: "numeric", min: "0", value: o[k] ?? 0, oninput: (e) => (o[k] = Number(e.target.value) || 0), ...extra });
  const check = (o, k, label, onchange) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; onchange?.(); } }), label);
  const diasChecks = (arr, set) => h("div", { class: "chips" }, SEMANA.map((n) => h("label", { class: "check" },
    h("input", { type: "checkbox", checked: arr().includes(n), onchange: (e) => set(e.target.checked ? [...arr(), n] : arr().filter((x) => x !== n)) }), DN[n])));
  const quitar = (fn) => h("button", { class: "btn btn--ghost btn--sm", type: "button", "aria-label": "Quitar", text: "×", onclick: fn });

  // ---------- Tienda ----------
  const estadoTienda = h("b");
  const pintarEstado = () => (estadoTienda.className = d.abierto ? "badge-on" : "badge-off", estadoTienda.textContent = d.abierto ? "Abierta: está tomando pedidos" : "Cerrada: no entran pedidos por la web");
  pintarEstado();
  const seccionTienda = h("section", { class: "card" }, h("h2", { text: "Tu tienda" }),
    h("div", { class: "tienda-estado" }, estadoTienda, check(d, "abierto", "Tomar pedidos", pintarEstado)),
    campo("Mensaje cuando está cerrada", txt(d, "avisoCerrado", { maxlength: "160" })),
    campo("Aviso destacado arriba de la tienda (opcional)", txt(d, "aviso", { maxlength: "200", placeholder: "Ej: ¡Ya podés encargar tu rosca de Pascua!" })),
    h("div", { class: "form-grid two" },
      campo("Nombre", txt(d, "salon", { maxlength: "40" })),
      campo("Tu WhatsApp (con código de país)", txt(d, "waNumber", { inputmode: "numeric", maxlength: "15" }), "Ej: 5491155551234. A este número te escriben los clientes.")));

  // ---------- Días y horarios ----------
  const franjasBox = h("div", { class: "rows" });
  const pintarFranjas = () => fill(franjasBox, ...d.franjas.map((f, i) => h("div", { class: "row-edit" },
    campo("Desde", h("input", { type: "time", value: f.desde, oninput: (e) => (f.desde = e.target.value) })),
    campo("Hasta", h("input", { type: "time", value: f.hasta, oninput: (e) => (f.hasta = e.target.value) })),
    campo("Para", h("select", { onchange: (e) => (f.tipo = e.target.value) }, [["ambos", "Retiro y envío"], ["retiro", "Solo retiro"], ["envio", "Solo envío"]].map(([v, t]) => h("option", { value: v, text: t, selected: f.tipo === v })))),
    campo("Pedidos máx.", num(f, "cupo"), "0 = sin límite"),
    quitar(() => { d.franjas.splice(i, 1); pintarFranjas(); }),
    h("div", { class: "wide" }, h("small", { class: "mini", text: "Días (ninguno = todos):" }), diasChecks(() => f.dias, (v) => (f.dias = v)))))
  );
  pintarFranjas();

  const cerradosBox = h("div", { class: "chips-fechas" });
  const pintarCerrados = () => fill(cerradosBox, ...(d.cerrados.length ? d.cerrados.map((c, i) => h("span", {}, `${fechaLarga(c.date)}${c.motivo ? " · " + c.motivo : ""}`,
    h("button", { type: "button", "aria-label": "Quitar", text: "×", onclick: () => { d.cerrados.splice(i, 1); pintarCerrados(); } }))) : [h("small", { class: "mini", text: "Ninguna" })]));
  pintarCerrados();
  const nuevaFecha = h("input", { type: "date", min: hoy });
  const nuevoMotivo = h("input", { maxlength: "60", placeholder: "Motivo (opcional)" });

  const seccionDias = h("section", { class: "card" }, h("h2", { text: "Días y horarios" }),
    h("div", { class: "field" }, h("span", { text: "Días que NO entregás" }), diasChecks(() => d.closedDays, (v) => (d.closedDays = v))),
    h("div", { class: "form-grid two" },
      campo("Hasta cuántos días adelante se puede pedir", num(d, "daysAhead", { min: "1", max: "90" })),
      campo("Pedidos máximos por día", num(d, "cupoDia"), "0 = sin límite"),
      campo("Hora de corte: días antes", num(d.corte, "dias", { max: "14" }), "1 = para mañana se pide hasta hoy"),
      campo("Hora de corte: hora", h("input", { type: "time", value: d.corte.hora, oninput: (e) => (d.corte.hora = e.target.value) }))),
    h("h3", { text: "Franjas horarias de retiro y envío" }), franjasBox,
    h("div", { class: "btn-row" }, h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar franja", onclick: () => { d.franjas.push({ desde: "10:00", hasta: "12:00", tipo: "ambos", cupo: 0, dias: [] }); pintarFranjas(); } })),
    h("h3", { text: "Fechas puntuales sin entregas (feriados, vacaciones)" }), cerradosBox,
    h("div", { class: "form-grid two" }, nuevaFecha, nuevoMotivo),
    h("div", { class: "btn-row" }, h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar fecha", onclick: () => {
      if (!nuevaFecha.value) return toast("Elegí una fecha", true);
      if (!d.cerrados.some((c) => c.date === nuevaFecha.value)) d.cerrados.push({ date: nuevaFecha.value, motivo: nuevoMotivo.value });
      d.cerrados.sort((a, b) => a.date.localeCompare(b.date));
      nuevaFecha.value = ""; nuevoMotivo.value = "";
      pintarCerrados();
    } })));

  // ---------- Retiro y envío ----------
  // Envío por distancia: se mide en línea recta desde el local, con OpenStreetMap (gratis, sin claves)
  const dirLocal = h("input", { value: d.envio.origen?.direccion || "", maxlength: "160", placeholder: "Ej: Mitre 100, San Carlos de Bariloche" });
  const ubicado = h("p", { class: "mini" });
  const pintarUbicado = () => {
    const o = d.envio.origen;
    fill(ubicado, o ? ["Ubicado en: " + o.direccion + " · ", h("a", { href: `https://www.openstreetmap.org/?mlat=${o.lat}&mlon=${o.lng}#map=17/${o.lat}/${o.lng}`, target: "_blank", rel: "noopener noreferrer", text: "ver en el mapa" })] : "Todavía no ubicaste tu local.");
  };
  const btnUbicar = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Ubicar en el mapa", onclick: async (e) => {
    e.target.disabled = true;
    try {
      const r = await api.geocodificar(dirLocal.value);
      d.envio.origen = { direccion: r.label, lat: r.lat, lng: r.lng };
      pintarUbicado();
      toast(r.aprox ? "No encontramos el número exacto: ubicamos la calle. Revisá «ver en el mapa» o usá «Usar mi ubicación»" : "Local ubicado. Abrí «ver en el mapa» y revisá que sea el lugar correcto", r.aprox);
    } catch (x) { toast(x.message, true); }
    e.target.disabled = false;
  } });
  // Ubicar el local con el GPS del dispositivo (conviene hacerlo desde el celular, estando en el local)
  // Con el local el error se paga caro (todas las distancias salen de ahí): se pide una lectura más precisa que para un cliente
  const btnGps = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Usar mi ubicación actual", onclick: async (e) => {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = "Buscando tu ubicación…";
    const volver = () => { btn.disabled = false; btn.textContent = "Usar mi ubicación actual"; };
    let pos;
    try {
      pos = await medirUbicacion({ buena: 25, maxima: 80, onProgreso: (m) => { btn.textContent = `Buscando tu ubicación… (±${metros(m)})`; } });
    } catch (x) { toast(mensajeUbicacion(x, { escribir: "Podés escribir la dirección." }), true); return volver(); }
    try {
      const r = await api.geocodificarGps(pos.lat, pos.lng);
      d.envio.origen = { direccion: r.label, lat: r.lat, lng: r.lng };
      pintarUbicado();
      toast(`Local ubicado con tu ubicación actual (precisión ±${metros(pos.precision)}). Abrí «ver en el mapa» y revisá que sea el lugar correcto`);
    } catch (x) { toast(x.message, true); }
    volver();
  } });
  const tramosBox = h("div", { class: "rows" });
  const pintarTramos = () => fill(tramosBox, ...d.envio.tramos.map((t, i) => h("div", { class: "row-edit" },
    campo("Hasta (km)", num(t, "km", { step: "0.5", min: "0.5", inputmode: "decimal" })),
    campo("Costo del envío", num(t, "precio", { step: "100" })),
    quitar(() => { d.envio.tramos.splice(i, 1); pintarTramos(); }))));
  pintarUbicado();
  pintarTramos();
  const bloqueDistancia = h("div", {}, h("h3", { text: "Envío por distancia" }),
    h("p", { class: "mini", text: "Medimos los kilómetros en línea recta desde tu local hasta la dirección del cliente. El último tramo es el límite: más lejos no se acepta el pedido." }),
    campo("Dirección de tu local", dirLocal, "Con calle, número y localidad"),
    h("div", { class: "btn-row" }, btnUbicar, btnGps), ubicado,
    h("h3", { text: "Tramos de distancia" }), tramosBox,
    h("div", { class: "btn-row" }, h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar tramo", onclick: () => { d.envio.tramos.push({ km: (d.envio.tramos.at(-1)?.km || 0) + 3, precio: 0 }); pintarTramos(); } })));
  // Envío por barrio: vos cargás los barrios a los que llegás y cuánto cuesta cada uno (no depende de ningún mapa)
  d.envio.barrios = d.envio.barrios || [];
  const barriosBox = h("div", { class: "rows" });
  const pintarBarrios = () => fill(barriosBox, ...d.envio.barrios.map((b, i) => h("div", { class: "row-edit" },
    campo("Barrio", txt(b, "n", { maxlength: "60", placeholder: "Ej: Centro" })),
    campo("Costo del envío", num(b, "precio", { step: "100" })),
    quitar(() => { d.envio.barrios.splice(i, 1); pintarBarrios(); }))));
  pintarBarrios();
  const bloqueBarrios = h("div", {}, h("h3", { text: "Envío por barrio" }),
    h("p", { class: "mini", text: "Cargá los barrios a los que hacés envíos y cuánto cuesta llegar a cada uno. Tu cliente elige su barrio y después escribe su dirección. Si su barrio no está en la lista, no puede pedir envío." }),
    barriosBox,
    h("div", { class: "btn-row" }, h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar barrio", onclick: () => { d.envio.barrios.push({ n: "", precio: 0 }); pintarBarrios(); } })));
  const verMetodo = () => { bloqueBarrios.hidden = d.envio.metodo !== "barrios"; bloqueDistancia.hidden = d.envio.metodo === "barrios"; };
  const bloqueEnvio = h("div", {},
    campo("¿Cómo cobrás el envío?", h("select", { onchange: (e) => { d.envio.metodo = e.target.value; verMetodo(); } },
      [["barrios", "Por barrio (una lista de barrios con su precio)"], ["distancia", "Por distancia (kilómetros desde tu local)"]].map(([v, t]) => h("option", { value: v, text: t, selected: d.envio.metodo === v })))),
    bloqueBarrios, bloqueDistancia,
    campo("Envío gratis desde (opcional)", num(d.envio, "gratisDesde", { step: "1000" }), "Compra mínima para que el envío sea gratis. 0 = nunca"),
    campo("Aclaración para envíos (opcional)", txt(d.envio, "nota", { maxlength: "160", placeholder: "Ej: Enviamos con moto propia" })));
  verMetodo();
  const bloqueRetiro = h("div", {},
    campo("Dirección de retiro", txt(d.retiro, "direccion", { maxlength: "120" })),
    campo("Aclaración para retiros (opcional)", txt(d.retiro, "nota", { maxlength: "160", placeholder: "Ej: Tocá timbre 2B" })));
  const verEntrega = () => { bloqueEnvio.hidden = !d.envio.enabled; bloqueRetiro.hidden = !d.retiro.enabled; };
  verEntrega();
  const seccionEntrega = h("section", { class: "card" }, h("h2", { text: "Retiro y envío" }),
    check(d.retiro, "enabled", "Retiro en el local", verEntrega), bloqueRetiro,
    check(d.envio, "enabled", "Envío a domicilio", verEntrega), bloqueEnvio);

  // ---------- Cobros ----------
  const p = d.pago;
  // Mercado Pago: estado de la conexión
  const botonConectar = (texto) => h("button", { class: "btn btn--sm", type: "button", text: texto, onclick: async (e) => {
    e.target.disabled = true;
    try {
      const { url } = await api.mpConectar();
      const destino = urlAuthMp(url);
      if (!destino) throw new Error("No pudimos abrir Mercado Pago.");
      location.assign(destino);
    } catch (x) { toast(x.message, true); e.target.disabled = false; }
  } });
  const desconectar = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Desconectar", onclick: async () => {
    if (!confirm("¿Desconectar Mercado Pago? Los clientes dejan de ver esa forma de pago hasta que vuelvas a conectar.")) return;
    try { await api.mpDesconectar(); toast("Mercado Pago desconectado"); ctx.refresh(); } catch (e) { toast(e.message, true); }
  } });
  let estadoMp;
  if (mp?.source === "oauth") estadoMp = h("div", {}, h("p", { class: "ok-note", text: `✅ Cuenta de Mercado Pago conectada${mp.userId ? " (usuario " + mp.userId + ")" : ""}. Los pagos entran a esa cuenta y el pedido se confirma solo.` }), desconectar);
  else if (mp?.source === "token") estadoMp = h("p", { class: "ok-note", text: "✅ Mercado Pago conectado con la clave cargada en Netlify. Los pagos se confirman solos." });
  else if (mp?.oauth?.available) {
    estadoMp = h("div", { class: "alert" },
      h("b", { text: mp.needsReconnect ? "La conexión con Mercado Pago venció" : "Falta conectar tu cuenta de Mercado Pago" }),
      h("p", { text: "Vas a iniciar sesión en Mercado Pago y autorizar los cobros en tu cuenta. No se comparte tu contraseña." }),
      botonConectar(mp.needsReconnect ? "Volver a conectar" : "Conectar con Mercado Pago"));
  } else {
    estadoMp = h("div", { class: "alert" }, h("b", { text: "Falta conectar Mercado Pago" }),
      h("p", { text: "En Netlify cargá MP_CLIENT_ID y MP_CLIENT_SECRET (aplicación compartida) o, si es una cuenta propia, MP_ACCESS_TOKEN, y volvé a publicar." }));
  }
  const conectada = mp?.source === "oauth";
  const bloqueMp = h("div", { class: "grupo" }, estadoMp,
    campo("Minutos que se guarda el pedido mientras se paga", num(p, "holdMinutes", { min: "10", max: "120" }), "Si no paga en ese tiempo, el pedido se cancela solo y el cupo se libera."),
    conectada ? null : h("p", { class: "sub", text: "Aviso de pagos (webhook), opcional: en Mercado Pago → Tu aplicación → Webhooks, cargá esta dirección y marcá el evento “Pagos”:" }),
    conectada ? null : h("code", { class: "copy-code", text: mp?.webhookUrl || "" }),
    mp?.oauth?.available && !conectada ? h("details", {}, h("summary", { text: "Datos para quien administra la aplicación" }),
      h("p", { text: "Dirección de redirección que debe estar registrada en la aplicación de Mercado Pago:" }),
      h("code", { class: "copy-code", text: mp.oauth.redirectUri })) : null);
  const bloqueTransf = h("div", { class: "grupo" },
    h("div", { class: "form-grid two" },
      campo("Alias", txt(p.transferencia, "alias", { maxlength: "20", autocapitalize: "off" })),
      campo("CBU / CVU (opcional)", txt(p.transferencia, "cbu", { maxlength: "22", inputmode: "numeric" })),
      campo("Titular", txt(p.transferencia, "holder", { maxlength: "60" })),
      campo("Aclaración (opcional)", txt(p.transferencia, "nota", { maxlength: "160", placeholder: "Ej: Mandá el comprobante por WhatsApp" }))),
    h("small", { class: "mini", text: "El pedido queda pendiente hasta que vos marques que recibiste la transferencia." }));
  const verPagos = () => { bloqueMp.hidden = !p.mp.enabled; bloqueTransf.hidden = !p.transferencia.enabled; };
  verPagos();

  // Pago en efectivo y seña, por tipo de pedido (retirar o envío)
  const TITULO_TIPO = { retiro: "Pedidos para retirar", envio: "Envíos" };
  const bloqueTipo = (modo) => {
    const s = p.sena[modo], resto = modo === "retiro" ? "retirar" : "recibir";
    const ejemplo = h("small", { class: "mini" }), nota = h("small", { class: "mini" });
    const pintar = () => {
      // Si la seña se pide en todos los pedidos, pagar en efectivo sería una salida sin seña: no se puede ofrecer.
      // Con un monto mínimo sí: los pedidos más chicos pueden pagarse en efectivo y desde ese monto se exige seña.
      const siempre = s.enabled && !(s.desde > 0);
      if (siempre) p.efectivo[modo] = false;
      inputEfectivo.checked = !!p.efectivo[modo];
      inputEfectivo.disabled = siempre;
      campos.hidden = ejemplo.hidden = nota.hidden = !s.enabled;
      nota.textContent = siempre
        ? `Con seña en todos los ${TIPO_PEDIDO[modo]} no se ofrece «${PAGAR_EFECTIVO[modo]}»: el saldo se cobra igual al ${resto}.`
        : `Los ${TIPO_PEDIDO[modo]} de menos de ${money(s.desde)} se pueden pagar en efectivo; desde ese monto se exige seña y esa opción no se ofrece.`;
      const base = s.desde > 0 ? s.desde : 20000;
      ejemplo.textContent = `Ej: en un pedido de ${money(base)} se paga ${money(Math.round((base * s.percent) / 100))} al pedir y el resto al ${resto}.`
        + (s.desde > 0 ? ` Los pedidos de menos de ${money(s.desde)} no piden seña.` : "");
    };
    const chkEfectivo = check(p.efectivo, modo, PAGAR_EFECTIVO[modo], pintar);
    const inputEfectivo = chkEfectivo.querySelector("input");
    const campos = h("div", { class: "form-grid two" },
      campo("Porcentaje de seña", num(s, "percent", { min: "5", max: "100", oninput: (e) => { s.percent = Number(e.target.value) || 0; pintar(); } })),
      campo("Pedir seña solo desde (pesos, opcional)", num(s, "desde", { min: "0", step: "1000", oninput: (e) => { s.desde = Number(e.target.value) || 0; pintar(); } }), "0 = se pide en todos los pedidos."));
    const bloque = h("div", { class: "grupo" }, h("h3", { text: TITULO_TIPO[modo] }),
      chkEfectivo,
      check(s, "enabled", "Pedir seña (se paga por Mercado Pago o transferencia)", pintar),
      campos, ejemplo, nota);
    pintar();
    return bloque;
  };

  const seccionCobros = h("section", { class: "card" }, h("h2", { text: "Cobros" }),
    campo("Compra mínima", num(d, "minimo", { step: "1000" }), "0 = sin mínimo"),
    h("h3", { text: "Cobrar online" }),
    check(p.mp, "enabled", "Mercado Pago (se confirma solo)", verPagos), bloqueMp,
    check(p.transferencia, "enabled", "Transferencia (vos confirmás el pago)", verPagos), bloqueTransf,
    h("p", { class: "lead", text: "Sin seña, el cliente paga el total al pedir (online) o en efectivo si lo dejás activo. Con seña, paga un porcentaje al pedir y el resto al retirar o recibir." }),
    bloqueTipo("retiro"), bloqueTipo("envio"));

  // ---------- Condiciones ----------
  const seccionPolitica = h("section", { class: "card" }, h("h2", { text: "Condiciones del pedido" }),
    h("p", { class: "lead", text: "Si escribís algo, el cliente tiene que aceptarlo antes de confirmar. Ideal para dejar claro qué pasa con cancelaciones, cambios o pedidos no retirados." }),
    h("label", { class: "field" }, h("span", { class: "vh", text: "Condiciones" }),
      h("textarea", { maxlength: "800", rows: "4", value: d.politica, placeholder: "Ej: Los pedidos se pueden cancelar hasta 48 hs antes. La seña no se devuelve si no retirás el pedido.", oninput: (e) => (d.politica = e.target.value) })));

  // ---------- Aviso diario ----------
  const r = d.reminders;
  const probar = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Mandarme un correo de prueba", onclick: async () => {
    probar.disabled = true;
    try { const j = await api.recordatorioPrueba(); toast("Te mandamos un correo de prueba a " + j.to); } catch (e) { toast(e.message, true); }
    probar.disabled = false;
  } });
  const bloqueAviso = h("div", {},
    mail?.configured ? null : h("div", { class: "alert" }, h("b", { text: "Falta la clave de correo" }), h("p", { text: "Para que lleguen los correos, cargá RESEND_API_KEY en Netlify (está explicado en la guía)." })),
    h("div", { class: "form-grid two" },
      campo("Correo donde te llega el aviso", txt(r, "email", { type: "email", maxlength: "120", autocomplete: "email" })),
      campo("A partir de qué hora", h("select", { onchange: (e) => (r.hour = Number(e.target.value)) }, Array.from({ length: 18 }, (_, i) => i + 6).map((n) => h("option", { value: n, text: `${n}:00`, selected: r.hour === n }))))),
    h("div", { class: "btn-row" }, probar),
    h("p", { class: "sub", text: "La prueba se envía al correo ya guardado. Con el remitente de prueba de Resend, el aviso solo llega al correo con el que creaste la cuenta de Resend." }));
  bloqueAviso.hidden = !r.enabled;
  const seccionAviso = h("section", { class: "card" }, h("h2", { text: "Aviso diario por correo" }),
    check(r, "enabled", "Recibir cada día un correo con lo que hay que preparar y entregar mañana", () => (bloqueAviso.hidden = !r.enabled)),
    bloqueAviso);

  // ---------- Seguridad: segundo paso al ingresar (app autenticadora) ----------
  // Se activa y se desactiva al instante: no depende del botón "Guardar cambios".
  const segBox = h("div");
  const agrupar = (s) => s.replace(/(.{4})/g, "$1 ").trim();
  const campoCodigo = () => h("input", { type: "text", inputmode: "numeric", maxlength: "7", autocomplete: "one-time-code", placeholder: "123456", "aria-label": "Código de 6 números de tu app" });
  const pintarSeg = (estado, pasos = null) => {
    if (estado.activo) {
      const codigo = campoCodigo();
      const quitar2 = h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Desactivar", onclick: async (e) => {
        e.target.disabled = true;
        try { await api.dosPasosDesactivar(codigo.value); toast("Segundo paso desactivado"); pintarSeg(await api.dosPasos()); } catch (x) { toast(x.message, true); e.target.disabled = false; }
      } });
      fill(segBox,
        h("p", { class: "ok-note", text: "✅ Activado: para entrar se pide tu clave y un código de tu app autenticadora." }),
        estado.apagado ? h("div", { class: "alert" }, h("b", { text: "Está apagado desde Netlify" }), h("p", { text: "La variable ADMIN_2FA vale “off”, así que hoy se entra solo con la clave. Para volver a pedir el código, borrá esa variable en Netlify y volvé a publicar." })) : null,
        h("p", { class: "mini", text: "Si perdés el celular: en Netlify → Environment variables cargá ADMIN_2FA con el valor off, volvé a publicar el sitio y vas a poder entrar solo con la clave. Después lo activás de nuevo." }),
        campo("Para desactivarlo, escribí el código actual", codigo), h("div", { class: "btn-row" }, quitar2));
      return;
    }
    if (!pasos) {
      fill(segBox,
        h("p", { text: "Hoy se entra al panel solo con la clave. Con el segundo paso, además hace falta un código de 6 números que cambia cada 30 segundos en tu celular. Aunque alguien consiga tu clave, no puede entrar." }),
        h("div", { class: "btn-row" }, h("button", { class: "btn btn--sm", type: "button", text: "Activar segundo paso", onclick: async (e) => {
          e.target.disabled = true;
          try { pintarSeg(estado, await api.dosPasosIniciar()); } catch (x) { toast(x.message, true); e.target.disabled = false; }
        } })));
      return;
    }
    const codigo = campoCodigo();
    fill(segBox,
      h("ol", { class: "pasos" },
        h("li", { text: "Instalá en tu celular Google Authenticator (o Microsoft Authenticator, Authy)." }),
        h("li", {}, "En la app tocá “+” y elegí “Ingresar clave de configuración”. Si estás entrando desde el mismo celular, tocá ", h("a", { href: pasos.uri, text: "abrir en mi app" }), "."),
        h("li", { text: "Como clave escribí este código (tipo: basada en tiempo):" })),
      h("code", { class: "copy-code", text: agrupar(pasos.secret) }),
      h("p", { class: "mini", text: "Guardala en un lugar seguro. Quien tenga esta clave puede generar tus códigos." }),
      campo("Escribí el código de 6 números que muestra la app", codigo),
      h("div", { class: "btn-row" },
        h("button", { class: "btn btn--sm", type: "button", text: "Confirmar y activar", onclick: async (e) => {
          e.target.disabled = true;
          try { await api.dosPasosActivar(codigo.value); toast("Segundo paso activado"); pintarSeg(await api.dosPasos()); } catch (x) { toast(x.message, true); e.target.disabled = false; }
        } }),
        h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Cancelar", onclick: () => pintarSeg(estado) })));
  };
  if (dos) pintarSeg(dos);
  const seccionSeguridad = dos ? h("section", { class: "card" }, h("h2", { text: "Seguridad al ingresar" }), segBox) : null;

  const guardar = h("button", { class: "btn btn--primary", type: "button", text: "Guardar cambios", onclick: async () => {
    guardar.disabled = true;
    try {
      await api.putConfig(structuredClone(d), version);
      toast("Cambios guardados");
      ctx.refresh();
    } catch (e) { toast(e.message, true); }
    guardar.disabled = false;
  } });

  fill(root, 
    h("h1", { text: "Ajustes" }),
    h("p", { class: "lead", text: "Lo que cambies acá se ve enseguida en tu tienda. Los productos se cargan en la pestaña Productos." }),
    seccionTienda, seccionDias, seccionEntrega, seccionCobros, seccionPolitica, seccionAviso, seccionSeguridad,
    h("div", { class: "savebar" }, guardar));
}
