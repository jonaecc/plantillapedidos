import { api } from "./api.js";
import { h, icon, toast } from "./ui.js";

const $ = (id) => document.getElementById(id);

const ICONOS = {
  inicio: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  pedidos: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  produccion: "M4 21V10l5 3V10l5 3V10l6 4v7zM4 21h16",
  productos: "M5 8h14l-1 12H6L5 8zM9 8V6a3 3 0 016 0v2",
  clientes: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-1a6 6 0 0112 0v1M17 11a3 3 0 100-6M22 21v-1a5 5 0 00-4-4.9",
  ajustes: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 .8-1.5-1L15 5h-4l-.5 1.8-1.5 1-2-.8-2 4 2 1v2l-2 1 2 4 2-.8 1.5 1L11 21h4l.5-1.8 1.5-1 2 .8 2-4-2-1z",
};
const RUTAS = [
  ["inicio", "Inicio", () => import("./views/inicio.js")],
  ["pedidos", "Pedidos", () => import("./views/pedidos.js")],
  ["produccion", "Producción", () => import("./views/produccion.js")],
  ["productos", "Productos", () => import("./views/productos.js")],
  ["clientes", "Clientes", () => import("./views/clientes.js")],
  ["ajustes", "Ajustes", () => import("./views/ajustes.js")],
];

const tabs = $("tabs");
for (const [id, label] of RUTAS) tabs.append(h("a", { href: "#/" + id, "data-r": id }, icon(ICONOS[id]), h("span", { text: label })));

// La ruta puede llevar un parámetro: #/pedidos/2026-03-04
const actual = () => {
  const [id, arg] = location.hash.replace(/^#\//, "").split("/");
  return RUTAS.some((r) => r[0] === id) ? { id, arg: arg ? decodeURIComponent(arg) : "" } : { id: "inicio", arg: "" };
};

let token = 0; // evita que una vista lenta pise a la que se abrió después
async function mostrar() {
  const { id, arg } = actual();
  const mine = ++token;
  for (const a of tabs.children) {
    if (a.dataset.r === id) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const view = $("view");
  try {
    const mod = await RUTAS.find((r) => r[0] === id)[2]();
    const fresh = document.createElement("div");
    await mod.render(fresh, { refresh: mostrar, arg });
    if (mine !== token) return;
    view.replaceChildren(...fresh.childNodes);
    // Algunas pantallas (Productos) se vuelven a dibujar solas después de cada acción. Su contenedor quedó vacío
    // al mover los hijos, así que lo apuntamos a la pantalla real; si ya se abrió otra, no pisa nada.
    fresh.replaceChildren = (...kids) => { if (mine === token) view.replaceChildren(...kids); };
    document.title = RUTAS.find((r) => r[0] === id)[1] + " · " + (document.querySelector(".brand b")?.textContent || "");
  } catch (e) {
    if (mine !== token) return;
    view.replaceChildren(
      h("h1", { text: "No pudimos cargar esta sección" }),
      h("p", { class: "err", text: e.message }),
      h("button", { class: "btn", type: "button", text: "Reintentar", onclick: mostrar })
    );
  }
}

$("logout").addEventListener("click", async () => {
  try { await api.logout(); } catch { /* igual salimos */ }
  location.replace("/admin/login.html");
});

window.addEventListener("hashchange", () => { window.scrollTo(0, 0); $("view").scrollTo?.(0, 0); mostrar(); });

// Entrar al panel exige una sesión válida; si no la hay, api.js manda al login
api.me().then(mostrar).catch(() => {});
window.addEventListener("online", () => toast("Volvió la conexión"));
