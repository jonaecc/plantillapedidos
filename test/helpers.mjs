// Store falso con la misma interfaz que Netlify Blobs: escrituras condicionales (onlyIfNew / onlyIfMatch con etag)
// atómicas como las reales, datos binarios con metadatos y list por prefijo.
export function fakeStore() {
  const m = new Map(); // clave → { v, etag, bin, metadata }
  let n = 0;
  const etag = () => `"e${++n}"`;
  return {
    m: { get: (k) => m.get(k)?.v, has: (k) => m.has(k), keys: () => m.keys(), get size() { return m.size; } },
    async get(k, o = {}) {
      const r = m.get(k);
      if (!r) return null;
      if (r.bin) return o.type === "arrayBuffer" ? r.v.slice(0) : new TextDecoder().decode(r.v);
      return o.type === "json" ? structuredClone(r.v) : JSON.stringify(r.v);
    },
    async getWithMetadata(k, o = {}) {
      const r = m.get(k);
      if (!r) return null;
      return { data: await this.get(k, o), etag: r.etag, metadata: structuredClone(r.metadata || {}) };
    },
    async setJSON(k, v, o = {}) {
      if (o.onlyIfNew && m.has(k)) return { modified: false };
      if (o.onlyIfMatch && m.get(k)?.etag !== o.onlyIfMatch) return { modified: false };
      const e = etag();
      m.set(k, { v: structuredClone(v), etag: e });
      return { modified: true, etag: e };
    },
    async set(k, data, o = {}) {
      const buf = data instanceof ArrayBuffer ? data.slice(0) : new TextEncoder().encode(String(data)).buffer;
      const e = etag();
      m.set(k, { v: buf, bin: true, etag: e, metadata: o.metadata || {} });
      return { modified: true, etag: e };
    },
    async list(o = {}) { return { blobs: [...m.keys()].filter((k) => !o.prefix || k.startsWith(o.prefix)).map((key) => ({ key, etag: m.get(key).etag })) }; },
    async delete(k) { m.delete(k); },
  };
}
export const fakeStores = () => ({
  pedidos: fakeStore(), archivo: fakeStore(), codigos: fakeStore(), cupos: fakeStore(), limites: fakeStore(),
  config: fakeStore(), clientes: fakeStore(), fotos: fakeStore(),
});

// Configuración fija para las pruebas (no depende de lo que cada negocio escriba en negocio.mjs).
// Todos los días abiertos, corte el día anterior a las 20, dos franjas, retiro y envío.
export const CONFIG = {
  salon: "Negocio de prueba",
  waNumber: "5491155551234",
  daysAhead: 14,
  closedDays: [],
  corte: { dias: 1, hora: "20:00" },
  franjas: [
    { id: "manana01", desde: "10:00", hasta: "13:00", tipo: "ambos", cupo: 0, dias: [] },
    { id: "tarde001", desde: "17:00", hasta: "20:00", tipo: "ambos", cupo: 0, dias: [] },
  ],
  cupoDia: 0,
  retiro: { enabled: true, direccion: "Calle Falsa 123", nota: "" },
  envio: { enabled: true, zonas: [{ id: "zcentro1", n: "Centro", precio: 2000, gratisDesde: 30000 }, { id: "zlejos01", n: "Afueras", precio: 4000, gratisDesde: 0 }], nota: "" },
  pago: {
    adelanto: { modo: "total", percent: 50 },
    mp: { enabled: false },
    transferencia: { enabled: true, alias: "mi.negocio.ok", cbu: "", holder: "Ana", nota: "" },
    efectivo: { enabled: true },
    holdMinutes: 30,
  },
  reminders: { enabled: false, email: "", hour: 20 },
};
export const PRODUCTS = [
  { id: "ptorta01", n: "Torta", cat: "Tortas", price: 20000, cupo: 3, maxPorPedido: 2,
    opciones: [{ n: "Sabor", req: true, choices: [{ n: "Chocolate", d: 0 }, { n: "Frutilla", d: 2000 }] }], mensaje: true },
  { id: "pmedia01", n: "Medialunas x12", cat: "Panadería", price: 6000 },
  { id: "pespec01", n: "Torta especial", cat: "Tortas", price: 50000, anticipacion: 3 },
  { id: "psabad01", n: "Pan de sábado", cat: "Panadería", price: 3000, dias: [6] },
];

export async function seed(stores, cfg = {}, products = PRODUCTS) {
  await stores.config.setJSON("settings", { ...structuredClone(CONFIG), ...cfg });
  await stores.config.setJSON("productos", structuredClone(products));
}
