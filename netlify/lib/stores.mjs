// Los almacenes de Netlify Blobs que usa la app.
export const makeStores = (getStore) => ({
  pedidos: getStore({ name: "pedidos", consistency: "strong" }), // pedidos activos (clave = fecha_código)
  archivo: getStore({ name: "archivo", consistency: "strong" }), // pedidos cancelados (historial)
  codigos: getStore({ name: "codigos", consistency: "strong" }), // índice: código del pedido → dónde está guardado
  cupos: getStore({ name: "cupos", consistency: "strong" }), // lo ya comprometido por día (pedidos, franjas, unidades)
  limites: getStore({ name: "limites", consistency: "strong" }), // topes por dispositivo, intentos de login, pagos en espera
  config: getStore({ name: "config", consistency: "strong" }), // ajustes y productos editables desde el panel
  clientes: getStore({ name: "clientes", consistency: "strong" }), // notas por cliente
  fotos: getStore({ name: "fotos", consistency: "strong" }), // fotos de los productos
});
