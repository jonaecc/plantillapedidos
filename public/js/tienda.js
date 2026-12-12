// Tienda pública: elegir cómo y cuándo recibir, armar el carrito, confirmar y seguir el pedido.
// El servidor vuelve a validar y calcular todo: esto solo sirve para mostrar y avisar rápido.
import {
  METODO_LABEL, MSG_DIRECCION, PAGAR_EFECTIVO, direccionCompleta, enviaPorBarrio, envioPorKm, franjasDelDia, itemText, kmTxt, money, productBlock, shippingCost, unitPrice, resumenPedido, waDigits, zonaDeEnvio,
} from "../shared/rules.mjs";
import { DN, MN, copiar, fill, fechaCorta, fechaLarga, franjaTxt, h, icon, local, openDialog, toast } from "../core/dom.js";
import { parseKey, dowOf } from "../shared/rules.mjs";
import { mensajeUbicacion, medirUbicacion, metros } from "../shared/ubicacion.mjs";

const $ = (id) => document.getElementById(id);
const app = $("app");
const API = "/api/pedidos";
const CART_KEY = "pedido_carrito_v1";
const LAST_KEY = "pedido_ultimos_v1";
const INTENTO_KEY = "pedido_intento_v1";

// Una clave por intento de compra: si se reintenta el mismo pedido (se cortó internet), el servidor no lo duplica
let intento = local.get(INTENTO_KEY);
const claveDeIntento = (huella) => {
  if (intento?.huella !== huella) {
    intento = { huella, id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("") };
    local.set(INTENTO_KEY, intento);
  }
  return intento.id;
};
const olvidarIntento = () => { intento = null; local.del(INTENTO_KEY); };

const IC = {
  bolsa: "M5 8h14l-1 12H6L5 8zM9 8V6a3 3 0 016 0v2",
  moto: "M5 17a2 2 0 104 0 2 2 0 10-4 0M15 17a2 2 0 104 0 2 2 0 10-4 0M7 17h8l2-6h-5l-2 3H6M14 6h3l2 5",
  tienda: "M4 10l1-5h14l1 5M4 10v10h16V10M4 10h16M9 20v-5h6v5",
  wa: "M4 20l1.3-3.8A8 8 0 1112 20a8 8 0 01-4-1.1L4 20z",
  reloj: "M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z",
  menos: "M6 12h12",
  mas: "M12 6v12M6 12h12",
  atras: "M15 6l-6 6 6 6",
};

// ---------- Estado ----------
let cfg = null; // configuración pública
let rem = null; // lo que queda libre en el día elegido
const guardado = local.get(CART_KEY, {});
const st = {
  modo: guardado.modo || null,
  date: guardado.date || null,
  franja: guardado.franja || null,
  calc: guardado.calc || null, // envío medido: { dir | gps, km, label } (el precio se recalcula con la configuración de ahora)
  barrio: guardado.barrio || null, // envío por barrio: id del barrio elegido
  cart: Array.isArray(guardado.cart) ? guardado.cart : [], // [{ pid, qty, opts:[{g,c}], mensaje }]
};
const persist = () => local.set(CART_KEY, { modo: st.modo, date: st.date, franja: st.franja, calc: st.calc, barrio: st.barrio, cart: st.cart });

const prodById = (id) => cfg.productos.find((p) => p.id === id);
const lineKey = (l) => l.pid + "|" + JSON.stringify(l.opts || []) + "|" + (l.mensaje || "");
const lineUnit = (l) => {
  const p = prodById(l.pid);
  if (!p) return 0;
  const chosen = (l.opts || []).map((o) => p.opciones.find((g) => g.n === o.g)?.choices.find((c) => c.n === o.c)).filter(Boolean);
  return unitPrice(p, chosen);
};
const cartCount = () => st.cart.reduce((s, l) => s + l.qty, 0);
const subtotal = () => st.cart.reduce((s, l) => s + lineUnit(l) * l.qty, 0);
const enCarrito = (pid) => st.cart.filter((l) => l.pid === pid).reduce((s, l) => s + l.qty, 0);
// Cuántas unidades más se pueden agregar de un producto (por cupo del día y por tope por pedido)
const libres = (p) => {
  let n = p.maxPorPedido - enCarrito(p.id);
  if (st.date && rem?.date === st.date && rem.productos[p.id] != null) n = Math.min(n, rem.productos[p.id] - enCarrito(p.id));
  return Math.max(0, n);
};
// Motivo por el que un producto no se puede pedir para la fecha elegida (o null)
const bloqueo = (p) => {
  if (!st.date) return null;
  const b = productBlock(cfg, { ...p, activo: true }, st.date);
  if (b) return b;
  if (rem?.date === st.date && rem.productos[p.id] === 0) return "agotado para ese día";
  return null;
};

// ---------- Utilidades de pantalla ----------
const fotoUrl = (id) => (id ? "/fotos/" + encodeURIComponent(id) : null);
const foto = (p, cls = "pfoto") =>
  p.foto
    ? h("img", { class: cls, src: fotoUrl(p.foto), alt: "", loading: "lazy", decoding: "async", width: "400", height: "400" })
    : h("div", { class: cls + " pfoto--vacia", "aria-hidden": "true", text: (p.n[0] || "?").toUpperCase() });
const waLink = (text) => `https://wa.me/${waDigits(cfg?.waNumber || "")}?text=${encodeURIComponent(text)}`;
const desdePrecio = (p) => {
  const extra = p.opciones.filter((g) => g.req).reduce((s, g) => s + Math.min(...g.choices.map((c) => c.d)), 0);
  const varia = p.opciones.some((g) => g.choices.some((c) => c.d !== g.choices[0].d));
  return (varia ? "desde " : "") + money(p.price + extra);
};
const corteTxt = () => {
  const { dias, hora } = cfg.corte;
  if (dias === 0) return `Podés pedir para el mismo día hasta las ${hora} hs.`;
  if (dias === 1) return `Pedidos para mañana: hasta hoy a las ${hora} hs.`;
  return `Pedí con ${dias} días de anticipación (hasta las ${hora} hs).`;
};

async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "No pudimos cargar los datos."), { status: r.status });
  return j;
}

// ============================================================================
//  Tienda
// ============================================================================
async function cargarDia() {
  if (!st.date) { rem = null; return; }
  try { rem = await getJSON(`${API}?dia=${st.date}`); } catch { rem = null; /* el servidor igual controla al confirmar */ }
}

function seccionEntrega() {
  const sec = h("section", { class: "card entrega", "aria-labelledby": "h-entrega" });
  const pintar = () => {
    const modos = cfg.modos;
    if (!modos.includes(st.modo)) st.modo = modos.length === 1 ? modos[0] : null;
    if (!cfg.dias.includes(st.date)) st.date = null;
    const franjas = st.date && st.modo ? franjasDelDia(cfg, st.date, st.modo) : [];
    if (!franjas.some((f) => f.id === st.franja)) st.franja = null;

    const kids = [h("h2", { id: "h-entrega", text: "¿Cómo y cuándo lo recibís?" })];
    if (modos.length > 1) {
      kids.push(h("div", { class: "modos", role: "group", "aria-label": "Forma de entrega" },
        modos.map((m) => h("button", {
          type: "button", class: "modo", "aria-pressed": String(st.modo === m),
          onclick: () => { st.modo = m; persist(); pintar(); pintarCatalogo(); },
        }, icon(m === "retiro" ? IC.tienda : IC.moto), h("span", {}, h("b", { text: m === "retiro" ? "Retiro" : "Envío" }), h("small", { text: m === "retiro" ? "Lo buscás por el local" : "Te lo llevamos" }))))));
    }
    if (st.modo === "retiro" && cfg.retiro.direccion) kids.push(h("p", { class: "info", text: "Retirás en " + cfg.retiro.direccion + (cfg.retiro.nota ? ". " + cfg.retiro.nota : "") }));
    if (st.modo === "envio") {
      const tr = cfg.envio.tramos.map((t) => `hasta ${kmTxt(t.km)}: ${t.precio ? money(t.precio) : "gratis"}`).join(" · ");
      const base = cfg.envio.metodo === "barrios" ? "Envíos según tu barrio (lo elegís al confirmar el pedido)" : "Envíos según la distancia (" + tr + ")";
      kids.push(h("p", { class: "info", text: base + (cfg.envio.gratisDesde ? `. Gratis desde ${money(cfg.envio.gratisDesde)}` : "") + (cfg.envio.nota ? ". " + cfg.envio.nota : "") }));
    }

    if (st.modo) {
      if (!cfg.dias.length) {
        kids.push(h("p", { class: "aviso", text: "Por ahora no hay días disponibles para pedir. Escribinos por WhatsApp." }));
      } else {
        kids.push(h("h3", { text: "Día" }));
        kids.push(h("div", { class: "dias", role: "group", "aria-label": "Día de entrega" },
          cfg.dias.map((k) => {
            const { d, m } = parseKey(k);
            return h("button", {
              type: "button", class: "dia", "aria-pressed": String(st.date === k), "aria-label": fechaLarga(k),
              onclick: async () => { st.date = k; st.franja = null; persist(); await cargarDia(); pintar(); pintarCatalogo(); },
            }, h("small", { text: k === cfg.hoy ? "Hoy" : DN[dowOf(k)] }), h("b", { text: String(d) }), h("small", { text: MN[m - 1] }));
          })));
        kids.push(h("p", { class: "hint", text: corteTxt() }));
      }
    }
    if (st.date && st.modo) {
      kids.push(h("h3", { text: "Horario" }));
      if (rem?.lleno) kids.push(h("p", { class: "aviso", text: "Ese día ya está completo. Elegí otro día." }));
      else if (!franjas.length) kids.push(h("p", { class: "aviso", text: "No hay horarios de " + (st.modo === "envio" ? "envío" : "retiro") + " para ese día. Elegí otro." }));
      else {
        kids.push(h("div", { class: "franjas", role: "group", "aria-label": "Horario" },
          franjas.map((f) => {
            const n = rem?.date === st.date ? rem.franjas[f.id] : null;
            return h("button", {
              type: "button", class: "franja", "aria-pressed": String(st.franja === f.id), disabled: n === 0,
              onclick: () => { st.franja = f.id; persist(); pintar(); },
            }, h("b", { text: franjaTxt(f) }), n === 0 ? h("small", { text: "Completo" }) : n != null && n <= 3 ? h("small", { text: `Quedan ${n}` }) : null);
          })));
      }
    }
    fill(sec, ...kids);
  };
  pintar();
  return sec;
}

let catalogo = null;
function pintarCatalogo() {
  if (!catalogo) return;
  // Lo que el negocio marcó como «agotado» para el día elegido no se muestra
  const visibles = cfg.productos.filter((p) => !(st.date && p.agotado.includes(st.date)));
  const cats = [...new Set(visibles.map((p) => p.cat))];
  const kids = [h("h2", { class: "titulo-cat", text: st.date ? `Productos para el ${fechaLarga(st.date)}` : "Nuestros productos" })];
  if (!st.date) kids.push(h("p", { class: "hint", text: "Elegí arriba el día para ver qué hay disponible." }));
  if (cats.length > 1) {
    kids.push(h("nav", { class: "cats", "aria-label": "Categorías" },
      cats.map((c, i) => h("a", { href: "#cat-" + i, text: c }))));
  }
  cats.forEach((c, i) => {
    kids.push(h("h3", { class: "cat", id: "cat-" + i, text: c }));
    kids.push(h("ul", { class: "prods" }, visibles.filter((p) => p.cat === c).map(tarjeta)));
  });
  if (!cfg.productos.length) kids.push(h("p", { class: "aviso", text: "Todavía no hay productos cargados." }));
  fill(catalogo, ...kids);
}

function tarjeta(p) {
  const b = bloqueo(p);
  const n = enCarrito(p.id);
  const quedan = st.date && rem?.date === st.date ? rem.productos[p.id] : null;
  const simple = !p.opciones.length && !p.mensaje;
  let accion;
  if (b) accion = h("span", { class: "tag tag--off", text: b.charAt(0).toUpperCase() + b.slice(1) });
  else if (simple && n > 0) {
    accion = h("div", { class: "stepper", role: "group", "aria-label": "Cantidad de " + p.n },
      h("button", { type: "button", "aria-label": "Quitar uno", onclick: () => cambiarSimple(p, -1) }, icon(IC.menos)),
      h("output", { text: String(n) }),
      h("button", { type: "button", "aria-label": "Agregar uno", disabled: libres(p) <= 0, onclick: () => cambiarSimple(p, 1) }, icon(IC.mas)));
  } else {
    accion = h("button", { type: "button", class: "btn btn--sm", disabled: libres(p) <= 0, onclick: () => (simple ? cambiarSimple(p, 1) : elegir(p)) }, n > 0 ? `Agregar otro (${n})` : "Agregar");
  }
  return h("li", { class: "prod" + (b ? " prod--off" : "") },
    h("button", { type: "button", class: "prod-foto", "aria-label": "Ver " + p.n, onclick: () => elegir(p) }, foto(p)),
    h("div", { class: "prod-txt" },
      h("h4", { text: p.n }),
      p.desc ? h("p", { class: "desc", text: p.desc }) : null,
      h("p", { class: "precio" }, h("b", { text: desdePrecio(p) }),
        p.anticipacion > cfg.corte.dias ? h("span", { class: "tag", text: `Con ${p.anticipacion} días de anticipación` }) : null,
        quedan != null && quedan > 0 && quedan <= 5 ? h("span", { class: "tag tag--ac", text: `Quedan ${quedan}` }) : null),
      accion));
}

function cambiarSimple(p, delta) {
  const l = st.cart.find((x) => x.pid === p.id && !x.opts?.length && !x.mensaje);
  if (delta > 0 && libres(p) <= 0) return toast("No quedan más unidades para ese día.", true);
  if (l) l.qty += delta;
  else if (delta > 0) st.cart.push({ pid: p.id, qty: 1, opts: [], mensaje: "" });
  st.cart = st.cart.filter((x) => x.qty > 0);
  persist();
  refrescar();
}

// Ventana de producto: opciones, dedicatoria y cantidad
function elegir(p) {
  const b = bloqueo(p);
  const sel = {};
  for (const g of p.opciones) if (g.req && g.choices.length === 1) sel[g.n] = g.choices[0].n;
  let qty = 1, mensaje = "";
  openDialog(p.n, (close) => {
    const precio = h("b");
    const err = h("p", { class: "err", role: "alert" });
    const btn = h("button", { type: "button", class: "btn btn--block", disabled: !!b });
    const out = h("output", { text: "1" });
    const actualizar = () => {
      const chosen = p.opciones.map((g) => g.choices.find((c) => c.n === sel[g.n])).filter(Boolean);
      const u = unitPrice(p, chosen);
      precio.textContent = money(u);
      out.textContent = String(qty);
      btn.textContent = b ? b.charAt(0).toUpperCase() + b.slice(1) : `Agregar ${qty > 1 ? qty + " " : ""}· ${money(u * qty)}`;
    };
    const grupos = p.opciones.map((g, gi) => h("fieldset", { class: "opciones" },
      h("legend", {}, g.n, g.req ? h("small", { text: " (elegí una)" }) : h("small", { text: " (opcional)" })),
      h("div", { class: "pills" }, g.choices.map((c) => h("label", { class: "pill" },
        h("input", { type: "radio", name: "g" + gi, value: c.n, checked: sel[g.n] === c.n, onchange: () => { sel[g.n] = c.n; err.textContent = ""; actualizar(); } }),
        h("span", { text: c.n + (c.d ? ` (${c.d > 0 ? "+" : "−"}${money(Math.abs(c.d))})` : "") })))),
      !g.req ? h("button", { type: "button", class: "linklike", text: "Sin " + g.n.toLowerCase(), onclick: (e) => { delete sel[g.n]; e.target.closest("fieldset").querySelectorAll("input").forEach((i) => (i.checked = false)); actualizar(); } }) : null));
    actualizar();
    btn.onclick = () => {
      const falta = p.opciones.find((g) => g.req && !sel[g.n]);
      if (falta) { err.textContent = `Elegí ${falta.n.toLowerCase()}.`; return; }
      if (qty > libres(p)) { err.textContent = libres(p) ? `Podés agregar hasta ${libres(p)}.` : "No quedan más unidades para ese día."; return; }
      const line = { pid: p.id, qty, opts: p.opciones.filter((g) => sel[g.n]).map((g) => ({ g: g.n, c: sel[g.n] })), mensaje: mensaje.trim() };
      const igual = st.cart.find((x) => lineKey(x) === lineKey(line));
      if (igual) igual.qty += qty;
      else st.cart.push(line);
      persist();
      refrescar();
      close();
      toast(`Agregaste ${itemText({ ...line, n: p.n })}`);
    };
    return h("div", { class: "dlg-inner" },
      p.foto ? foto(p, "pfoto pfoto--grande") : null,
      p.desc ? h("p", { class: "desc-larga", text: p.desc }) : null,
      h("p", { class: "precio-dlg" }, precio, p.anticipacion > cfg.corte.dias ? h("span", { class: "tag", text: `Se pide con ${p.anticipacion} días de anticipación` }) : null),
      ...grupos,
      p.mensaje ? h("label", { class: "field" }, h("span", { text: p.mensajeLabel + " (opcional)" }),
        h("input", { maxlength: "80", placeholder: "Ej: ¡Feliz cumple, Sofi!", oninput: (e) => (mensaje = e.target.value) })) : null,
      h("div", { class: "qty-row" }, h("span", { text: "Cantidad" }),
        h("div", { class: "stepper", role: "group", "aria-label": "Cantidad" },
          h("button", { type: "button", "aria-label": "Uno menos", onclick: () => { qty = Math.max(1, qty - 1); actualizar(); } }, icon(IC.menos)),
          out,
          h("button", { type: "button", "aria-label": "Uno más", onclick: () => { qty = Math.min(Math.max(1, libres(p)), qty + 1); actualizar(); } }, icon(IC.mas)))),
      err, btn);
  }, { cls: "dlg-prod" });
}

function barraCarrito() {
  const n = cartCount();
  const bar = $("cartbar");
  bar.hidden = n === 0 || vista !== "tienda";
  $("cartbar-n").textContent = String(n);
  $("cartbar-total").textContent = money(subtotal());
  document.body.classList.toggle("con-barra", !bar.hidden);
}

let vista = "tienda";
function refrescar() {
  if (vista === "tienda") pintarCatalogo();
  barraCarrito();
}

function mostrarTienda() {
  vista = "tienda";
  const ultimos = local.get(LAST_KEY, []);
  const kids = [];
  if (cfg.aviso) kids.push(h("p", { class: "banner", text: cfg.aviso }));
  if (ultimos.length) {
    kids.push(h("a", { class: "ultimo", href: "?pedido=" + encodeURIComponent(ultimos[0].ref) }, icon(IC.bolsa), `Ver mi pedido #${ultimos[0].code}`));
  }
  if (!cfg.abierto) {
    kids.push(h("section", { class: "card cerrado" }, h("h2", { text: "Tienda cerrada por ahora" }), h("p", { text: cfg.avisoCerrado }),
      h("a", { class: "btn btn--wa", href: waLink("¡Hola! Quería hacer una consulta."), target: "_blank", rel: "noopener noreferrer" }, icon(IC.wa), "Escribinos por WhatsApp")));
    fill(app, ...kids);
    barraCarrito();
    return;
  }
  catalogo = h("section", { class: "catalogo", "aria-label": "Productos" });
  kids.push(seccionEntrega(), catalogo);
  kids.push(h("p", { class: "pie" }, "¿Dudas? ", h("a", { href: waLink("¡Hola! Tengo una consulta sobre un pedido."), target: "_blank", rel: "noopener noreferrer", text: "Escribinos por WhatsApp" })));
  fill(app, ...kids);
  pintarCatalogo();
  barraCarrito();
}

// ============================================================================
//  Confirmar pedido
// ============================================================================
function mostrarCheckout() {
  vista = "checkout";
  barraCarrito();
  window.scrollTo(0, 0);
  const datos = local.get("pedido_datos_v1", {});
  const form = { name: datos.name || "", phone: datos.phone || "", direccion: datos.direccion || "", piso: datos.piso || "", nota: "", metodo: cfg.metodos.length === 1 ? cfg.metodos[0] : null, acepta: false };
  const err = h("div", { class: "err", role: "alert", "aria-live": "polite" });
  const go = h("button", { type: "button", class: "btn btn--block btn--grande" });
  const caja = h("div");

  const volver = () => { history.length > 1 && history.state?.checkout ? history.back() : (mostrarTienda(), history.replaceState(null, "", location.pathname)); };

  const calcVigente = () => !!(st.calc && (st.calc.gps || st.calc.dir === form.direccion.trim()));
  // Envío por barrio: el cliente elige su barrio de la lista del vendedor y el precio sale de ahí (no hay mapa ni GPS)
  const porBarrio = enviaPorBarrio(cfg.envio);
  const barrioSel = () => (porBarrio ? cfg.envio.barrios.find((x) => x.id === st.barrio) || null : null);
  // A dónde y a qué precio se envía, con la lista y los tramos de AHORA (no con el precio que quedó guardado en el celular del cliente).
  // Es la misma cuenta que hace el servidor; null si todavía falta el barrio o la distancia, o si no llegamos.
  const zonaEnvio = () => zonaDeEnvio(cfg.envio, { barrio: st.barrio, km: !porBarrio && calcVigente() ? st.calc.km : null }).zona || null;
  // Al cambiar la dirección, el envío calculado deja de valer. Se redibuja una sola vez y se devuelve el cursor al campo.
  const cambioDireccion = (e) => {
    form.direccion = e.target.value;
    if (!st.calc || st.calc.gps) { persist(); return; } // con GPS, agregar piso/depto no invalida el cálculo
    st.calc = null;
    persist();
    const pos = e.target.selectionStart;
    pintar();
    const nuevo = caja.querySelector("[data-dir]");
    if (nuevo) { nuevo.focus(); nuevo.setSelectionRange(pos, pos); }
  };
  const calcularEnvio = async (e) => {
    err.textContent = "";
    const dir = form.direccion.trim();
    if (!direccionCompleta(dir)) { err.textContent = MSG_DIRECCION; return; }
    e.target.disabled = true;
    e.target.textContent = "Calculando…";
    try {
      const r = await getJSON(API + "?envio=" + encodeURIComponent(dir));
      st.calc = { dir, km: r.km, label: r.label, aprox: r.aprox === true };
      persist();
    } catch (x) { st.calc = null; err.textContent = x.message; }
    pintar();
  };

  // Medir con la ubicación del celular (el navegador pide permiso al cliente).
  // Se espera a que el GPS dé una lectura precisa: la primera que entrega el celular suele ser aproximada (antenas o wifi).
  const usarUbicacion = async (e) => {
    err.textContent = "";
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = "Buscando tu ubicación…";
    let pos;
    try {
      pos = await medirUbicacion({ onProgreso: (m) => { btn.textContent = `Buscando tu ubicación… (±${metros(m)})`; } });
    } catch (ex) {
      err.textContent = mensajeUbicacion(ex, { escribir: "Podés escribir la dirección y calcular el envío igual." });
      btn.disabled = false;
      btn.textContent = "Usar mi ubicación";
      return;
    }
    try {
      const lat = Math.round(pos.lat * 1e5) / 1e5, lng = Math.round(pos.lng * 1e5) / 1e5;
      const r = await getJSON(API + "?envioGps=" + lat + "," + lng);
      st.calc = { gps: { lat, lng }, precision: Math.round(pos.precision), dir: "", km: r.km, label: r.label };
      // Si todavía no escribió una dirección completa, le proponemos la calle que encontró el mapa para que la complete.
      // Si el mapa no devolvió una calle (solo coordenadas), no se rellena nada: la dirección la escribe el cliente.
      if (!direccionCompleta(form.direccion) && !/^Ubicación marcada/.test(String(r.label || ""))) {
        form.direccion = String(r.label || "").split(",").slice(0, 3).join(",").trim().slice(0, 120);
      }
      // La ubicación sirve para medir la distancia, pero igual hace falta la dirección con calle y número
      if (!direccionCompleta(form.direccion)) err.textContent = "Ya medimos la distancia con tu ubicación. Ahora escribí la calle y el número donde entregamos.";
      persist();
    } catch (x) { st.calc = null; err.textContent = x.message; }
    pintar();
  };

  // Dirección de entrega y piso/depto (los mismos campos para envío por barrio y por distancia)
  const camposDireccion = (pista, ejemplo) => [
    h("label", { class: "field" }, h("span", { text: "Dirección" }),
      h("input", { value: form.direccion, maxlength: "120", autocomplete: "street-address", placeholder: ejemplo, "data-dir": "1", oninput: cambioDireccion }),
      h("small", { text: pista })),
    h("label", { class: "field" }, h("span", { text: "Piso / departamento (si corresponde)" }),
      h("input", { value: form.piso, maxlength: "40", placeholder: "Ej: Piso 3, depto B", oninput: (e) => { form.piso = e.target.value; persist(); } })),
  ];

  // Envío por barrio: primero el barrio (de ahí sale el precio) y después la dirección y el piso/depto
  const seccionBarrios = (sub) => {
    const sel = barrioSel();
    const costo = shippingCost(zonaEnvio(), sub);
    return h("section", { class: "card" }, h("h2", { text: "¿A dónde lo llevamos?" }),
      h("label", { class: "field" }, h("span", { text: "Barrio" }),
        h("select", { id: "barrio", onchange: (e) => { st.barrio = e.target.value || null; persist(); pintar(); } },
          h("option", { value: "", text: "Elegí tu barrio", selected: !sel }),
          cfg.envio.barrios.map((b) => h("option", { value: b.id, text: b.n + " · " + (b.precio ? money(b.precio) : "gratis"), selected: sel?.id === b.id }))),
        h("small", { text: "Si tu barrio no está en la lista, escribinos por WhatsApp y vemos cómo hacerlo." })),
      sel ? h("p", { class: "info", role: "status", text: `Envío a ${sel.n}: ${costo ? money(costo) : "gratis"}${sel.precio && !costo ? " (gratis por tu compra)" : ""}.` }) : null,
      camposDireccion("Calle y número. Si no tiene número, poné «s/n».", "Calle y número"));
  };

  const pintar = () => {
    const sub = subtotal();
    const zona = st.modo === "envio" ? zonaEnvio() : null;
    const calcOk = !!zona;
    const r = resumenPedido(cfg, { modo: st.modo, subtotal: sub, zona, metodo: form.metodo });
    const { envio, total, metodos, ahora } = r;
    form.metodo = r.metodo;
    const medido = !porBarrio && calcVigente() ? envioPorKm(cfg.envio, st.calc.km) : null; // lo que se muestra bajo «Calcular envío»
    const franja = cfg.franjas.find((f) => f.id === st.franja);
    const problemas = [];
    if (!st.modo || !st.date || !franja) problemas.push("Elegí el día y el horario.");

    const lineas = st.cart.map((l) => {
      const p = prodById(l.pid);
      if (!p) return null;
      const b = bloqueo(p);
      if (b) problemas.push(`«${p.n}»: ${b}.`);
      return h("li", { class: "linea" + (b ? " linea--off" : "") },
        foto(p, "pfoto pfoto--mini"),
        h("div", { class: "linea-txt" },
          h("b", { text: p.n }),
          l.opts?.length ? h("small", { text: l.opts.map((o) => o.c).join(" · ") }) : null,
          l.mensaje ? h("small", { text: "“" + l.mensaje + "”" }) : null,
          b ? h("small", { class: "err-txt", text: b.charAt(0).toUpperCase() + b.slice(1) + " para ese día" }) : null,
          h("span", { class: "linea-precio", text: money(lineUnit(l) * l.qty) })),
        h("div", { class: "stepper stepper--sm", role: "group", "aria-label": "Cantidad de " + p.n },
          h("button", { type: "button", "aria-label": l.qty === 1 ? "Quitar" : "Uno menos", onclick: () => { l.qty--; st.cart = st.cart.filter((x) => x.qty > 0); persist(); if (!st.cart.length) return volver(); pintar(); } }, icon(IC.menos)),
          h("output", { text: String(l.qty) }),
          h("button", { type: "button", "aria-label": "Uno más", disabled: libres(p) <= 0, onclick: () => { l.qty++; persist(); pintar(); } }, icon(IC.mas))));
    });
    if (r.minimoFalta) problemas.push(`La compra mínima es de ${money(cfg.minimo)} (te faltan ${money(r.minimoFalta)}).`);

    // Solo cambian las opciones que se ofrecen: dependen de lo que el vendedor configuró para este tipo de pedido
    // (retiro o envío). Si la opción elegida deja de ofrecerse, se vuelve a elegir; si queda una sola, queda elegida.
    const metodoBox = h("fieldset", { class: "metodos" }, h("legend", { text: "¿Cómo pagás?" }),
      metodos.map((m) => {
        const ad = r.adelanto[m];
        const alRecibir = st.modo === "envio" ? "recibir" : "retirar";
        const det = m === "mercadopago"
          ? (ad < total ? `Pagás ahora una seña de ${money(ad)} y el resto al ${alRecibir}. Se confirma al instante.` : "Pagás ahora con tarjeta, débito o dinero en cuenta. Se confirma al instante.")
          : m === "transferencia"
            ? (ad < total
              ? `Transferís una seña de ${money(ad)} y el resto (${money(total - ad)}) lo pagás al ${alRecibir}. Te mostramos el alias al confirmar; el pedido queda confirmado cuando recibimos la transferencia.`
              : `Transferís ${money(total)} ahora. Te mostramos el alias al confirmar; el pedido queda confirmado cuando recibimos la transferencia.`)
            : st.modo === "envio"
              ? `Pagás ${money(total)} en efectivo al recibir el pedido (contraentrega).`
              : `Pagás ${money(total)} en efectivo al retirar.`;
        return h("label", { class: "metodo" },
          h("input", { type: "radio", name: "metodo", value: m, checked: form.metodo === m, onchange: () => { form.metodo = m; pintar(); } }),
          h("span", {}, h("b", { text: m === "efectivo" ? PAGAR_EFECTIVO[st.modo] : METODO_LABEL[m] }), h("small", { text: det })));
      }),
      // Si por la configuración del negocio no queda ninguna forma de pago (por ejemplo, Mercado Pago desconectado), no se deja al cliente sin explicación
      r.sePuedePagar ? null : h("p", { class: "mini", text: "Por ahora este pedido no se puede pagar desde la web. Escribinos por WhatsApp y lo resolvemos." }));

    const politica = cfg.politica
      ? h("div", { class: "politica" },
          h("details", {}, h("summary", { text: "Condiciones del pedido" }), h("p", { class: "pre", text: cfg.politica })),
          h("label", { class: "check" }, h("input", { type: "checkbox", checked: form.acepta, onchange: (e) => { form.acepta = e.target.checked; } }), "Leí y acepto las condiciones"))
      : null;

    go.textContent = form.metodo === "mercadopago" && ahora > 0 ? `Ir a pagar ${money(ahora)}` : "Confirmar pedido";
    go.disabled = problemas.length > 0 || !r.sePuedePagar; // sin ninguna forma de pago no se puede confirmar

    fill(caja, 
      h("button", { type: "button", class: "volver", onclick: volver }, icon(IC.atras), "Seguir comprando"),
      h("h1", { text: "Tu pedido" }),
      h("section", { class: "card" },
        h("div", { class: "resumen-entrega" },
          icon(st.modo === "envio" ? IC.moto : IC.tienda),
          h("p", {},
            h("b", { text: (st.modo === "envio" ? "Envío" : "Retiro") + (st.date ? " · " + fechaLarga(st.date) : "") }),
            h("span", { text: franja ? franjaTxt(franja) : "Falta elegir el horario" })),
          h("button", { type: "button", class: "linklike", text: "Cambiar", onclick: volver })),
        h("ul", { class: "lineas" }, lineas)),
      st.modo === "envio" && porBarrio
        ? seccionBarrios(sub)
        : st.modo === "envio"
        ? h("section", { class: "card" }, h("h2", { text: "¿A dónde lo llevamos?" }),
            camposDireccion("Con calle, número y localidad, así calculamos la distancia. Si no tiene número, poné «s/n».", "Calle, número y localidad"),
            h("div", { class: "btn-row" },
              h("button", { type: "button", class: "btn btn--ghost", id: "calc-envio", text: "Calcular envío", onclick: calcularEnvio }),
              h("button", { type: "button", class: "btn btn--ghost", id: "usar-ubicacion", text: "Usar mi ubicación", onclick: usarUbicacion })),
            medido
              ? h("p", { class: medido.fuera ? "err-txt" : "info", role: "status" },
                  medido.fuera
                    ? `Tu dirección queda a ${medido.kmTxt} y llegamos hasta ${medido.maxKmTxt}. Escribinos por WhatsApp y vemos cómo hacerlo.`
                    : `Queda a ${medido.kmTxt}: envío ${medido.precio ? money(medido.precio) : "gratis"}${medido.precio && cfg.envio.gratisDesde && sub >= cfg.envio.gratisDesde ? " (gratis por tu compra)" : ""}. ${st.calc.gps ? "Usamos tu ubicación" + (st.calc.precision ? ` (precisión ±${metros(st.calc.precision)})` : "") : "Ubicamos"}: ${st.calc.label}`)
              : null,
            medido && !medido.fuera && st.calc.aprox
              ? h("p", { class: "info info--aviso", role: "status", text: "Ojo: no encontramos el número exacto, así que la distancia es aproximada. Fijate que lo que dice «Ubicamos» sea tu calle, o tocá «Usar mi ubicación» si estás en el lugar de entrega." })
              : null)
        : null,
      h("section", { class: "card" }, h("h2", { text: "Tus datos" }),
        h("label", { class: "field" }, h("span", { text: "Nombre y apellido" }), h("input", { value: form.name, maxlength: "60", autocomplete: "name", oninput: (e) => (form.name = e.target.value) })),
        h("label", { class: "field" }, h("span", { text: "Tu WhatsApp" }), h("input", { value: form.phone, maxlength: "20", inputmode: "tel", autocomplete: "tel", placeholder: "Ej: 11 5555 1234", oninput: (e) => (form.phone = e.target.value) }), h("small", { text: "Te escribimos solo por tu pedido." })),
        h("label", { class: "field" }, h("span", { text: "¿Algo que debamos saber? (opcional)" }), h("textarea", { value: form.nota, maxlength: "300", rows: "2", placeholder: "Alergias, timbre, quién retira…", oninput: (e) => (form.nota = e.target.value) })),
        // Campo trampa para bots: las personas no lo ven
        h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, "Sitio web ", h("input", { id: "website", tabindex: "-1", autocomplete: "off" })))),
      h("section", { class: "card" }, metodoBox),
      h("section", { class: "card totales" },
        h("p", {}, h("span", { text: "Productos" }), h("span", { text: money(sub) })),
        st.modo === "envio" ? h("p", {}, h("span", { text: "Envío" }), h("span", { text: calcOk ? (envio ? money(envio) : "Gratis") : porBarrio ? "Elegí tu barrio" : "Calculá el envío" })) : null,
        h("p", { class: "total" }, h("span", { text: "Total" }), h("b", { text: money(total) })),
        form.metodo && ahora > 0 && ahora < total ? h("p", { class: "sub" }, h("span", { text: "Pagás ahora" }), h("span", { text: money(ahora) })) : null,
        form.metodo && ahora < total ? h("p", { class: "sub" }, h("span", { text: `Pagás al ${st.modo === "envio" ? "recibir" : "retirar"}` }), h("span", { text: money(r.alRecibir) })) : null),
      politica,
      problemas.length ? h("ul", { class: "problemas" }, problemas.map((t) => h("li", { text: t }))) : null,
      err, go);
  };

  go.onclick = async () => {
    err.textContent = "";
    if (!form.metodo) { err.textContent = "Elegí cómo pagás."; return; }
    if (cfg.politica && !form.acepta) { err.textContent = "Para seguir, aceptá las condiciones del pedido."; return; }
    if (st.modo === "envio" && porBarrio && !barrioSel()) { err.textContent = "Elegí tu barrio para calcular el envío."; return; }
    if (st.modo === "envio" && !direccionCompleta(form.direccion)) { err.textContent = MSG_DIRECCION; return; }
    if (st.modo === "envio" && !zonaEnvio()) { err.textContent = "Calculá el envío con tu dirección antes de confirmar."; return; }
    go.disabled = true;
    const prev = go.textContent;
    go.textContent = "Enviando…";
    try {
      local.set("pedido_datos_v1", { name: form.name, phone: form.phone, direccion: form.direccion, piso: form.piso });
      const datos = {
        modo: st.modo, date: st.date, franja: st.franja, direccion: form.direccion, piso: st.modo === "envio" ? form.piso : undefined, barrio: st.modo === "envio" && porBarrio ? st.barrio : undefined, gps: st.modo === "envio" && !porBarrio && st.calc?.gps ? st.calc.gps : undefined,
        name: form.name, phone: form.phone, nota: form.nota, metodo: form.metodo, acepta: form.acepta,
        website: document.getElementById("website")?.value || "",
        items: st.cart.map(({ pid, qty, opts, mensaje }) => ({ pid, qty, opts, mensaje })),
      };
      const r = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...datos, intento: claveDeIntento(JSON.stringify(datos)) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        err.textContent = j.error || "No pudimos tomar el pedido. Probá de nuevo.";
        if (r.status === 409) { await cargarDia(); pintar(); }
        return;
      }
      olvidarIntento();
      const ultimos = local.get(LAST_KEY, []).filter((x) => x.ref !== j.ref);
      local.set(LAST_KEY, [{ ref: j.ref, code: j.pedido.code, date: j.pedido.date }, ...ultimos].slice(0, 5));
      st.cart = [];
      persist();
      if (j.pay?.url) {
        go.textContent = "Abriendo Mercado Pago…";
        const destino = urlMp(j.pay.url);
        if (destino) return location.assign(destino);
      }
      history.replaceState(null, "", "?pedido=" + encodeURIComponent(j.ref));
      mostrarEstado(j.pedido, { nuevo: true });
    } catch {
      err.textContent = "Sin conexión. Revisá tu internet y probá de nuevo.";
    } finally {
      if (vista === "checkout") { go.disabled = false; go.textContent = prev; }
    }
  };

  pintar();
  fill(app, caja);
}

// Solo se viaja a Mercado Pago (nunca a otro sitio, aunque la respuesta dijera otra cosa)
const urlMp = (u) => { try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)mercadopago\.com(\.ar)?$/.test(x.hostname) ? x.href : null; } catch { return null; } };

// ============================================================================
//  Seguimiento del pedido
// ============================================================================
const ESTADOS = {
  pendiente: ["⏳", "Falta el pago", "Tu pedido está reservado. Se confirma cuando recibimos el pago."],
  confirmado: ["✅", "¡Pedido confirmado!", "Ya lo tenemos anotado. Te avisamos por WhatsApp cuando esté listo."],
  listo: ["🎉", "¡Tu pedido está listo!", ""],
  entregado: ["📦", "Pedido entregado", "¡Gracias por tu compra!"],
  no_retiro: ["⚠️", "El pedido no se retiró", "Escribinos por WhatsApp para coordinar."],
  cancelado: ["✖️", "Pedido cancelado", "Si tenés dudas, escribinos por WhatsApp."],
  vencido: ["⌛", "Venció el tiempo para pagar", "El pedido se canceló porque no recibimos el pago a tiempo. Si pagaste, escribinos y lo resolvemos."],
  revision: ["🔎", "Estamos revisando tu pago", "Recibimos un pago que no coincide con el pedido. Te escribimos para resolverlo."],
};

let refrescoEstado = null;
function mostrarEstado(o, { nuevo = false } = {}) {
  vista = "estado";
  document.querySelector(".toast")?.remove();
  barraCarrito();
  clearTimeout(refrescoEstado);
  const [emoji, titulo, texto] = ESTADOS[o.estado] || ESTADOS.pendiente;
  const lugar = o.modo === "envio" ? "Lo recibís" : "Lo retirás";
  const listoTxt = o.modo === "envio" ? "Sale para tu casa en el horario elegido." : `Ya podés pasar a buscarlo${o.retiro?.direccion ? " por " + o.retiro.direccion : ""}.`;
  const alRecibir = o.modo === "envio" ? "recibir" : "retirar";
  const debeAdelanto = o.estado === "pendiente" && !o.pago.paid && o.pago.adelanto > 0;
  const pagoTxt = ["cancelado", "vencido"].includes(o.estado) ? ""
    : debeAdelanto
      ? (o.pago.adelanto < o.total ? `Pagás ${money(o.pago.adelanto)} ahora y ${money(o.total - o.pago.adelanto)} al ${alRecibir}.` : `Pagás el total ahora.`)
      : o.pago.saldo > 0
        ? `${o.pago.pagado > 0 ? "Pagaste " + money(o.pago.pagado) + ". " : ""}Pagás ${money(o.pago.saldo)} al ${alRecibir}.`
        : o.pago.pagado > 0 ? "Pagado" : "";

  const kids = [
    h("div", { class: "estado-head estado--" + o.estado },
      h("span", { class: "estado-emoji", "aria-hidden": "true", text: emoji }),
      h("h1", { text: titulo }),
      h("p", { text: o.estado === "listo" ? listoTxt : texto }),
      h("p", { class: "codigo" }, "Pedido ", h("b", { text: "#" + o.code }))),
  ];

  // Pago pendiente con Mercado Pago
  if (o.pago.payUrl && urlMp(o.pago.payUrl)) {
    const min = o.pago.holdUntil ? Math.max(0, Math.round((o.pago.holdUntil - Date.now()) / 60000)) : null;
    kids.push(h("section", { class: "card pago-box" },
      h("p", { text: `Pagá ${money(o.pago.adelanto)} con Mercado Pago para confirmar.` + (min ? ` Te guardamos el pedido ${min} minuto${min === 1 ? "" : "s"} más.` : "") }),
      h("a", { class: "btn btn--block btn--grande", href: urlMp(o.pago.payUrl), text: "Pagar " + money(o.pago.adelanto) }),
      h("p", { class: "hint", text: "Si ya pagaste, esperá unos segundos: esta pantalla se actualiza sola." })));
    refrescoEstado = setTimeout(() => cargarEstado(o.ref, { silencioso: true }), 12000);
  }
  // Transferencia pendiente
  if (o.transferencia) {
    const t = o.transferencia;
    const fila = (lbl, val) => val ? h("div", { class: "fila" }, h("span", {}, h("small", { text: lbl }), h("b", { text: val })),
      h("button", { type: "button", class: "copy", text: "Copiar", onclick: (e) => copiar(val, e.target) })) : null;
    kids.push(h("section", { class: "card pago-box" },
      h("h2", { text: `Transferí ${money(t.amount)}` }),
      fila("Alias", t.alias), fila("CBU / CVU", t.cbu), t.holder ? h("p", { class: "hint", text: "Titular: " + t.holder }) : null,
      fila("Monto", String(t.amount)),
      t.nota ? h("p", { class: "hint", text: t.nota }) : null,
      h("a", { class: "btn btn--wa btn--block", target: "_blank", rel: "noopener noreferrer", href: waLink(`¡Hola! Te mando el comprobante de la transferencia de ${money(t.amount)} del pedido #${o.code}.`) }, icon(IC.wa), "Enviar comprobante por WhatsApp")));
  }

  kids.push(h("section", { class: "card" },
    h("dl", { class: "facts" },
      h("dt", { text: lugar }), h("dd", { text: `${fechaLarga(o.date)}, de ${franjaTxt(o.franja)}` }),
      o.modo === "envio" ? [h("dt", { text: "Dirección" }), h("dd", { text: `${o.direccion} (${o.zona?.n || ""})` })] : null,
      o.modo === "retiro" && o.retiro?.direccion ? [h("dt", { text: "Dónde" }), h("dd", { text: o.retiro.direccion })] : null),
    h("ul", { class: "lineas lineas--estado" }, o.items.map((i) => h("li", { class: "linea" },
      h("div", { class: "linea-txt" }, h("b", { text: `${i.qty}× ${i.n}` }),
        i.opts?.length ? h("small", { text: i.opts.map((x) => x.c).join(" · ") }) : null,
        i.mensaje ? h("small", { text: "“" + i.mensaje + "”" }) : null),
      h("span", { class: "linea-precio", text: money(i.subtotal) })))),
    h("div", { class: "totales" },
      o.envio ? h("p", {}, h("span", { text: "Envío" }), h("span", { text: money(o.envio) })) : null,
      h("p", { class: "total" }, h("span", { text: "Total" }), h("b", { text: money(o.total) })),
      pagoTxt ? h("p", { class: "sub" }, h("span", { text: pagoTxt })) : null)));

  const link = location.origin + location.pathname + "?pedido=" + encodeURIComponent(o.ref);
  kids.push(h("section", { class: "card acciones" },
    nuevo ? h("p", { class: "hint", text: "Guardá este link para ver cómo va tu pedido:" }) : null,
    h("button", { type: "button", class: "btn btn--ghost btn--block", text: "Copiar link del pedido", onclick: (e) => copiar(link, e.target) }),
    h("a", { class: "btn btn--wa btn--block", target: "_blank", rel: "noopener noreferrer", href: waLink(`¡Hola! Te escribo por mi pedido #${o.code} para el ${fechaLarga(o.date)}.`) }, icon(IC.wa), "Consultar por WhatsApp"),
    h("a", { class: "btn btn--soft btn--block", href: location.pathname, text: "Hacer otro pedido" })));

  fill(app, ...kids);
  window.scrollTo(0, 0);
}

async function cargarEstado(ref, { silencioso = false, params = "" } = {}) {
  try {
    const o = await getJSON(`${API}?pedido=${encodeURIComponent(ref)}${params}`);
    mostrarEstado(o);
  } catch (e) {
    if (silencioso) return;
    fill(app, h("section", { class: "card cerrado" },
      h("h1", { text: e.status === 404 ? "No encontramos ese pedido" : "No pudimos cargar tu pedido" }),
      h("p", { text: e.status === 404 ? "Revisá que el link esté completo." : "Revisá tu conexión y probá de nuevo." }),
      h("a", { class: "btn btn--block", href: location.pathname, text: "Ir a la tienda" })));
  }
}

// ============================================================================
//  Inicio
// ============================================================================
$("cartbar-btn").addEventListener("click", () => {
  history.pushState({ checkout: true }, "", "#tu-pedido");
  mostrarCheckout();
});
window.addEventListener("popstate", () => { if (vista === "checkout" && !history.state?.checkout) mostrarTienda(); });

async function init() {
  const qs = new URLSearchParams(location.search);
  try {
    cfg = await getJSON(`${API}?config`);
  } catch {
    fill(app, h("section", { class: "card cerrado" }, h("h1", { text: "No pudimos cargar la tienda" }), h("p", { text: "Revisá tu conexión y recargá la página." }),
      h("button", { type: "button", class: "btn btn--block", text: "Reintentar", onclick: () => location.reload() })));
    return;
  }
  // Se descartan del carrito los productos que ya no existen
  st.cart = st.cart.filter((l) => prodById(l.pid) && Number.isInteger(l.qty) && l.qty > 0);
  persist();

  const ref = qs.get("pedido");
  if (ref) {
    // Al volver de Mercado Pago llega el número de pago: el servidor lo verifica con Mercado Pago
    const pid = qs.get("payment_id") || qs.get("collection_id");
    await cargarEstado(ref, { params: pid && /^\d{3,20}$/.test(pid) ? "&payment_id=" + pid : "" });
    if (pid) history.replaceState(null, "", "?pedido=" + encodeURIComponent(ref)); // se limpia la URL
    return;
  }
  if (location.hash === "#tu-pedido") history.replaceState(null, "", location.pathname);
  await cargarDia();
  mostrarTienda();
}
init();
