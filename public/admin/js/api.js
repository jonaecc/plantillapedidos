// Todas las llamadas al servidor del panel. Si la sesión venció, vuelve al login.
async function call(method, path, body, { raw = false, type, version } = {}) {
  let r;
  try {
    r = await fetch("/api/admin/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": raw ? type : "application/json", "x-requested-with": "pedidos", ...(version ? { "x-version": version } : {}) },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Sin conexión. Revisá tu internet y probá de nuevo.");
  }
  if (r.status === 401) {
    location.replace("/admin/login.html");
    throw new Error("Tu sesión venció. Ingresá de nuevo.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Algo salió mal. Probá de nuevo."), { data: j, status: r.status });
  return j;
}

export const api = {
  me: () => call("GET", "me"),
  logout: () => call("POST", "logout"),
  resumen: () => call("GET", "resumen"),
  pedidos: (desde, hasta, cancelados = false) => call("GET", `pedidos?desde=${desde}&hasta=${hasta}${cancelados ? "&cancelados=1" : ""}`),
  buscar: (code) => call("GET", "buscar?code=" + encodeURIComponent(code)),
  pedido: (code, action, extra = {}) => call("POST", "pedido", { code, action, ...extra }),
  pedidoNuevo: (data) => call("POST", "pedido-nuevo", data),
  geocodificar: (direccion) => call("POST", "geocodificar", { direccion }),
  geocodificarGps: (lat, lng) => call("POST", "geocodificar", { lat, lng }),
  envioCalcular: (direccion) => call("POST", "envio-calcular", { direccion }),
  productos: () => call("GET", "productos"),
  producto: (p) => call("POST", "producto", p),
  borrarProducto: (id) => call("POST", "producto-borrar", { id }),
  agotado: (id, date, agotado) => call("POST", "producto-agotado", { id, date, agotado }),
  ordenar: (ids) => call("POST", "productos-orden", { ids }),
  subirFoto: (blob) => call("POST", "foto", blob, { raw: true, type: blob.type || "image/jpeg" }),
  clientes: () => call("GET", "clientes"),
  nota: (key, notes) => call("POST", "cliente-nota", { key, notes }),
  metricas: (dias) => call("GET", "metricas?dias=" + dias),
  getConfig: () => call("GET", "config"),
  putConfig: (config, version) => call("PUT", "config", config, { version }),
  recordatorioPrueba: () => call("POST", "recordatorio-prueba"),
  mpConectar: () => call("POST", "mp-conectar"),
  mpDesconectar: () => call("POST", "mp-desconectar"),
  dosPasos: () => call("GET", "2fa"),
  dosPasosIniciar: () => call("POST", "2fa-iniciar"),
  dosPasosActivar: (code) => call("POST", "2fa-activar", { code }),
  dosPasosDesactivar: (code) => call("POST", "2fa-desactivar", { code }),
  descartarPago: (paymentId) => call("POST", "pago-huerfano", { paymentId }),
};
