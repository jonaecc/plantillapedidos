// Piezas de interfaz compartidas por la tienda y el panel.
// Todo el texto entra como textContent (nunca innerHTML): lo que escriban los clientes no puede inyectar código.
// Fechas "AAAA-MM-DD" (core no depende de las reglas de cada negocio, por eso las dos que necesita están acá).
const parseKey = (k) => {
  const [y, m, d] = String(k).split("-").map(Number);
  return { y, m, d };
};
const dowOf = (key) => {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = domingo
};

export const DN = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
export const DL = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export const MN = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

export const fechaCorta = (key) => {
  const { d, m } = parseKey(key);
  return `${DN[dowOf(key)]} ${d} ${MN[m - 1]}`;
};
export const fechaLarga = (key) => {
  const { d, m } = parseKey(key);
  return `${DL[dowOf(key)]} ${d} de ${MN[m - 1]}`;
};
export const franjaTxt = (f) => `${f.desde} a ${f.hasta} hs`;

// Ícono simple en SVG (un solo trazo)
export function icon(path, cls = "ic") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", path);
  svg.append(p);
  return svg;
}

// Ventana modal con <dialog>: el foco queda adentro y Esc cierra.
export function openDialog(title, build, { cls = "" } = {}) {
  const dlg = h("dialog", { "aria-labelledby": "dlg-title", class: cls });
  const close = () => { dlg.close(); dlg.remove(); };
  const body = h("div", { class: "dlg" },
    h("div", { class: "dlg-head" },
      h("h2", { id: "dlg-title", text: title }),
      h("button", { class: "btn btn--ghost close", type: "button", "aria-label": "Cerrar", text: "×", onclick: close })
    ),
    build(close)
  );
  dlg.append(body);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener("cancel", () => setTimeout(() => dlg.remove()));
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

let toastTimer;
export function toast(msg, error = false) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: "toast" + (error ? " toast--error" : ""), role: "status", text: msg });
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), error ? 5000 : 2800);
}

// Guardado local (carrito, últimas reservas, datos del cliente). Si el navegador no deja, la página funciona igual.
export const local = {
  get(k, fallback = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } },
};

export async function copiar(texto, boton) {
  try {
    await navigator.clipboard.writeText(texto);
    const prev = boton.textContent;
    boton.textContent = "¡Copiado!";
    setTimeout(() => (boton.textContent = prev), 1600);
  } catch {
    toast("No se pudo copiar. Mantené apretado el texto para copiarlo.", true);
  }
}

// Reemplaza el contenido de un elemento ignorando los huecos (null/false) que dejan las partes opcionales
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
