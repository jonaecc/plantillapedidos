// Productos: alta, edición con foto, opciones (sabor, tamaño…), cupo por día, días y temporada. "Agotado hoy" con un toque.
import { money } from "../../../shared/rules.mjs";
import { api } from "../api.js";
import { DN, emptyState, h, openDialog, toast, fill } from "../ui.js";

const fotoUrl = (id) => "/fotos/" + encodeURIComponent(id);

// Achica la foto en el celular antes de subirla (más rápida para quien compra y entra en el límite)
async function achicar(file, max = 1200) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("No pudimos leer esa imagen. Probá con una foto JPG o PNG.");
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
    if (blob && blob.size <= 850 * 1024) return blob;
  }
  throw new Error("La foto sigue siendo muy pesada. Probá con otra.");
}

export async function render(root, ctx) {
  const { productos, hoy } = await api.productos();
  let lista = productos;
  const pintar = () => {
    const cats = [...new Set(lista.map((p) => p.cat))];
    const fila = (p, i) => {
      const agotadoHoy = p.agotado.includes(hoy);
      const detalle = [
        money(p.price),
        p.opciones.length ? p.opciones.map((g) => g.n).join(", ") : null,
        p.cupo ? `${p.cupo} por día` : null,
        p.dias.length ? p.dias.map((d) => DN[d]).join(" ") : null,
        p.anticipacion ? `${p.anticipacion} días antes` : null,
        !p.activo ? "oculto" : agotadoHoy ? "agotado hoy" : null,
      ].filter(Boolean).join(" · ");
      return h("li", { class: "prow" + (!p.activo || agotadoHoy ? " prow--off" : "") },
        p.foto ? h("img", { src: fotoUrl(p.foto), alt: "", loading: "lazy", width: "56", height: "56" }) : h("span", { class: "ph", "aria-hidden": "true", text: p.n[0]?.toUpperCase() || "?" }),
        h("span", { class: "quien" }, h("b", { text: p.n }), h("small", { text: detalle })),
        h("span", { class: "acc" },
          p.activo ? h("button", { class: "btn btn--ghost btn--sm", type: "button", text: agotadoHoy ? "Hay hoy" : "Agotado hoy", onclick: async (e) => {
            e.target.disabled = true;
            try { lista = (await api.agotado(p.id, hoy, !agotadoHoy)).productos; toast(agotadoHoy ? "Disponible otra vez hoy" : "Marcado agotado por hoy"); pintar(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
          } }) : null,
          h("button", { class: "btn btn--sm", type: "button", text: "Editar", onclick: () => editar(p) }),
          h("span", { class: "orden" },
            h("button", { type: "button", "aria-label": "Subir " + p.n, text: "▲", disabled: i === 0, onclick: () => mover(p.id, -1) }),
            h("button", { type: "button", "aria-label": "Bajar " + p.n, text: "▼", disabled: i === lista.length - 1, onclick: () => mover(p.id, 1) }))));
    };
    fill(root, 
      h("div", { class: "row-head" }, h("h1", { text: "Productos" }), h("button", { class: "btn btn--sm", type: "button", text: "+ Nuevo producto", onclick: () => editar(null) })),
      h("p", { class: "lead", text: "Lo que cargues acá aparece en tu tienda. «Agotado hoy» lo saca solo por hoy; mañana vuelve solo." }),
      lista.length ? cats.map((c) => [h("div", { class: "cat-row" }, h("h2", { class: "cat-h", text: c }), h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Renombrar", "aria-label": "Renombrar la categoría " + c, onclick: () => renombrar(c) })), h("ul", { class: "prods" }, lista.filter((p) => p.cat === c).map((p) => fila(p, lista.indexOf(p))))])
        : emptyState("Todavía no cargaste productos.", h("button", { class: "btn", type: "button", text: "Cargar el primero", onclick: () => editar(null) })));
  };

  const mover = async (id, d) => {
    const ids = lista.map((p) => p.id);
    const i = ids.indexOf(id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { lista = (await api.ordenar(ids)).productos; pintar(); } catch (e) { toast(e.message, true); }
  };

  const renombrar = (c) => openDialog("Renombrar categoría", (close) => {
    const err = h("p", { class: "err", role: "alert" });
    const input = h("input", { value: c, maxlength: "30", "aria-label": "Nombre de la categoría" });
    const ok = h("button", { class: "btn btn--block", type: "button", text: "Guardar nombre", onclick: async () => {
      err.textContent = "";
      ok.disabled = true;
      try { lista = (await api.renombrarCategoria(c, input.value)).productos; toast("Categoría renombrada"); close(); pintar(); } catch (e) { err.textContent = e.message; ok.disabled = false; }
    } });
    return h("div", { class: "dlg-inner" },
      h("label", { class: "field" }, h("span", { text: "Nombre que ve el cliente en la tienda" }), input),
      h("p", { class: "mini", text: "Se cambia en todos los productos de esta categoría. Si ya existe otra con ese nombre, se juntan." }),
      err, ok);
  });

  const editar = (orig) => {
    const p = structuredClone(orig || { n: "", desc: "", cat: lista.at(-1)?.cat || "Productos", price: 0, foto: "", activo: true, dias: [], desde: "", hasta: "", anticipacion: 0, cupo: 0, maxPorPedido: 20, opciones: [], mensaje: false, mensajeLabel: "Mensaje o dedicatoria", agotado: [] });
    openDialog(orig ? "Editar producto" : "Nuevo producto", (close) => {
      const root2 = h("div", { class: "dlg-inner" });
      const err = h("p", { class: "err", role: "alert" });
      const fotoBox = h("div", { class: "foto-edit" });
      const pintarFoto = (src) => {
        const input = h("input", { type: "file", accept: "image/*", class: "vh", id: "foto-file", onchange: async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const prev = URL.createObjectURL(f);
          pintarFoto(prev);
          try {
            const blob = await achicar(f);
            const r = await api.subirFoto(blob);
            p.foto = r.id;
            toast("Foto subida. Guardá el producto para que quede.");
          } catch (x) { toast(x.message, true); pintarFoto(p.foto ? fotoUrl(p.foto) : null); }
        } });
        fill(fotoBox, 
          src ? h("img", { src, alt: "Foto del producto" }) : h("span", { class: "ph", text: "Sin foto" }),
          h("span", { class: "btn-row" },
            h("label", { class: "btn btn--ghost btn--sm", for: "foto-file", text: src ? "Cambiar foto" : "Subir foto" }), input,
            src ? h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "Quitar", onclick: () => { p.foto = ""; pintarFoto(null); } }) : null));
      };
      pintarFoto(p.foto ? fotoUrl(p.foto) : null);

      const campo = (label, input, ayuda) => h("label", { class: "field" }, h("span", { text: label }), input, ayuda ? h("small", { class: "mini", text: ayuda }) : null);
      const num = (k, extra = {}) => h("input", { type: "number", inputmode: "numeric", min: "0", value: p[k] ?? 0, oninput: (e) => (p[k] = Number(e.target.value) || 0), ...extra });
      const txt = (k, extra = {}) => h("input", { value: p[k] ?? "", oninput: (e) => (p[k] = e.target.value), ...extra });

      const catInput = txt("cat", { maxlength: "30", placeholder: "Ej: Tortas" });
      const catOpciones = [...new Set(lista.map((x) => x.cat))];

      // Opciones (ej: Sabor: Chocolate / Frutilla +$2000)
      const gruposBox = h("div", { class: "rows" });
      const pintarGrupos = () => {
        fill(gruposBox, ...p.opciones.map((g, gi) => h("div", { class: "grupo" },
          h("div", { class: "grupo-head" },
            campo("Nombre de la opción", h("input", { value: g.n, maxlength: "30", placeholder: "Ej: Sabor", oninput: (e) => (g.n = e.target.value) })),
            h("label", { class: "check" }, h("input", { type: "checkbox", checked: g.req, onchange: (e) => (g.req = e.target.checked) }), "Obligatoria"),
            h("button", { class: "btn btn--ghost btn--sm", type: "button", "aria-label": "Quitar opción", text: "×", onclick: () => { p.opciones.splice(gi, 1); pintarGrupos(); } })),
          ...g.choices.map((c, ci) => h("div", { class: "choice" },
            h("input", { value: c.n, maxlength: "40", placeholder: "Ej: Chocolate", "aria-label": "Nombre", oninput: (e) => (c.n = e.target.value) }),
            h("input", { type: "number", value: c.d || 0, "aria-label": "Diferencia de precio", title: "Cuánto suma (o resta) al precio", oninput: (e) => (c.d = Number(e.target.value) || 0) }),
            h("button", { class: "btn btn--ghost btn--sm", type: "button", "aria-label": "Quitar", text: "×", onclick: () => { g.choices.splice(ci, 1); pintarGrupos(); } }))),
          h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar variante", onclick: () => { g.choices.push({ n: "", d: 0 }); pintarGrupos(); } }))));
      };
      pintarGrupos();

      const diasBox = h("div", { class: "chips" }, [1, 2, 3, 4, 5, 6, 0].map((d) => h("label", { class: "check" },
        h("input", { type: "checkbox", checked: p.dias.includes(d), onchange: (e) => { p.dias = e.target.checked ? [...p.dias, d] : p.dias.filter((x) => x !== d); } }), DN[d])));

      const guardar = h("button", { class: "btn btn--block", type: "button", text: "Guardar producto", onclick: async () => {
        err.textContent = "";
        guardar.disabled = true;
        try {
          const r = await api.producto({ ...p, opciones: p.opciones.map((g) => ({ ...g, choices: g.choices.filter((c) => c.n.trim()) })) });
          lista = r.productos;
          toast("Producto guardado");
          close();
          pintar();
        } catch (e) { err.textContent = e.message; guardar.disabled = false; }
      } });

      root2.append(
        fotoBox,
        campo("Nombre", txt("n", { maxlength: "60", placeholder: "Ej: Torta de chocolate" })),
        h("div", { class: "form-grid two" },
          campo("Precio", num("price", { step: "100" })),
          campo("Categoría", catInput, "Agrupa los productos en la tienda")),
        catOpciones.length ? h("div", { class: "cat-chips" }, h("small", { text: "Tocá una tuya o escribí un nombre nuevo para crear otra:" }),
          catOpciones.map((c) => h("button", { class: "btn btn--ghost btn--sm", type: "button", text: c, onclick: () => { p.cat = c; catInput.value = c; } }))) : null,
        campo("Descripción", h("textarea", { maxlength: "300", rows: "3", value: p.desc, oninput: (e) => (p.desc = e.target.value) })),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: p.activo, onchange: (e) => (p.activo = e.target.checked) }), "Visible en la tienda"),
        h("details", { open: p.opciones.length > 0 }, h("summary", { text: "Opciones y variantes (sabor, tamaño…)" }), gruposBox,
          h("button", { class: "btn btn--ghost btn--sm", type: "button", text: "+ Agregar opción", onclick: () => { p.opciones.push({ n: "", req: true, choices: [{ n: "", d: 0 }] }); pintarGrupos(); } })),
        h("details", { open: p.mensaje }, h("summary", { text: "Mensaje personalizado" }),
          h("label", { class: "check" }, h("input", { type: "checkbox", checked: p.mensaje, onchange: (e) => (p.mensaje = e.target.checked) }), "El cliente puede escribir un mensaje (ej: dedicatoria en la torta)"),
          campo("Cómo se llama el campo", txt("mensajeLabel", { maxlength: "40" }))),
        h("details", { open: !!(p.cupo || p.dias.length || p.anticipacion || p.desde || p.hasta) }, h("summary", { text: "Disponibilidad y cupos" }),
          h("div", { class: "form-grid two" },
            campo("Cuántos hacés por día", num("cupo"), "0 = sin límite"),
            campo("Máximo por pedido", num("maxPorPedido", { min: "1", max: "99" })),
            campo("Días de anticipación", num("anticipacion", { max: "30" }), "0 = la hora de corte general")),
          h("p", { class: "mini", text: "Días en que se ofrece (ninguno marcado = todos los días que abrís):" }), diasBox,
          h("div", { class: "form-grid two" },
            campo("Disponible desde", h("input", { type: "date", value: p.desde, onchange: (e) => (p.desde = e.target.value) }), "Para productos de temporada (opcional)"),
            campo("Disponible hasta", h("input", { type: "date", value: p.hasta, onchange: (e) => (p.hasta = e.target.value) })))),
        err, guardar,
        orig ? h("button", { class: "btn btn--danger btn--sm", type: "button", text: "Borrar producto", onclick: async () => {
          if (!confirm(`¿Borrar «${orig.n}»? Los pedidos ya hechos no se tocan.`)) return;
          try { lista = (await api.borrarProducto(orig.id)).productos; toast("Producto borrado"); close(); pintar(); } catch (e) { toast(e.message, true); }
        } }) : null);
      return root2;
    });
  };

  pintar();
}
