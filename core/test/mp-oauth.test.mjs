// Conexión con la cuenta de Mercado Pago de cada negocio. Compatibilidad: lo ya guardado (cifrado) tiene que seguir pudiendo leerse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_ID } from "../../app.mjs";
import { CONN_KEY, deleteConnection, loadConnection, resolveMp, saveConnection } from "../mp-oauth.mjs";

const memoria = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k), raw: m }; };
const stores = () => ({ config: memoria() });
const SECRETO = "client-secret-de-prueba-123";
const b64 = (u8) => Buffer.from(u8).toString("base64url");

test("guarda la conexión cifrada y la recupera con el mismo secreto; con otro secreto no se puede leer", async () => {
  const s = stores();
  await saveConnection(s, SECRETO, { access_token: "APP_USR-abc", refresh_token: "TG-xyz", user_id: 77 });
  const guardado = JSON.stringify(s.config.raw.get(CONN_KEY));
  assert.ok(!guardado.includes("APP_USR-abc") && !guardado.includes("TG-xyz"), "no queda en texto plano");
  assert.deepEqual(await loadConnection(s, SECRETO), { access_token: "APP_USR-abc", refresh_token: "TG-xyz", user_id: 77 });
  assert.equal(await loadConnection(s, "otro-secreto-distinto-456"), null);
  await deleteConnection(s);
  assert.equal(await loadConnection(s, SECRETO), null);
});

test("compatibilidad: una conexión cifrada con la clave de siempre (`<app>-mp-conexion:` + secreto) se sigue leyendo", async () => {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${APP_ID}-mp-conexion:` + SECRETO));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = new Uint8Array(12).fill(7);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ access_token: "APP_USR-viejo" })));
  const s = stores();
  await s.config.setJSON(CONN_KEY, { v: 1, iv: b64(iv), data: b64(new Uint8Array(data)) });
  assert.deepEqual(await loadConnection(s, SECRETO), { access_token: "APP_USR-viejo" });
});

// Almacén en memoria con escrituras condicionales (etag), como Netlify Blobs
const memoriaCas = () => {
  const m = new Map();
  let n = 0;
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k).v) : null),
    getWithMetadata: async (k) => (m.has(k) ? { data: structuredClone(m.get(k).v), etag: m.get(k).e } : null),
    setJSON: async (k, v, o = {}) => {
      if (o.onlyIfNew && m.has(k)) return { modified: false };
      if (o.onlyIfMatch && m.get(k)?.e !== o.onlyIfMatch) return { modified: false };
      m.set(k, { v: structuredClone(v), e: `"e${++n}"` });
      return { modified: true, etag: `"e${n}"` };
    },
    delete: async (k) => void m.delete(k),
  };
};
const DIA = 24 * 3600 * 1000;

for (const [nombre, estricto] of [["el refresh token viejo deja de servir", true], ["el refresh token viejo sigue sirviendo", false]]) {
  test(`dos cobros a la vez con el token por vencer (${nombre}): se renueva una sola vez y no se pierde el token nuevo`, async () => {
    const s = { config: memoriaCas() }, now = Date.now();
    await saveConnection(s, SECRETO, { accessToken: "tok-inicial-" + "x".repeat(20), refreshToken: "r0", expiresAt: now + 3 * DIA, userId: "1", lastTry: 0 });
    let valido = "r0", llamadas = 0;
    const oauth = {
      configured: true,
      async refresh(rt) {
        await new Promise((ok) => setTimeout(ok, 5));
        if (estricto && rt !== valido) throw new Error("mp_oauth_400");
        llamadas++;
        valido = "r" + llamadas;
        return { accessToken: `tok-${llamadas}-` + "y".repeat(20), refreshToken: valido, expiresAt: now + 180 * DIA, userId: "1" };
      },
    };
    const rs = await Promise.all([resolveMp({ stores: s, oauth, secret: SECRETO, now }), resolveMp({ stores: s, oauth, secret: SECRETO, now })]);
    assert.equal(llamadas, 1, "solo uno renueva");
    const c = await loadConnection(s, SECRETO);
    assert.equal(c.refreshToken, valido);
    assert.ok(c.expiresAt > now + 100 * DIA);
    assert.deepEqual(rs.map((r) => [r.source, r.needsReconnect]), [["oauth", false], ["oauth", false]]);
  });
}

test("si la renovación falla, no se insiste en cada cobro (se reintenta a los 10 minutos)", async () => {
  const s = { config: memoriaCas() }, now = Date.now();
  await saveConnection(s, SECRETO, { accessToken: "tok-inicial-" + "x".repeat(20), refreshToken: "r0", expiresAt: now + 3 * DIA, userId: "1", lastTry: 0 });
  let llamadas = 0;
  const oauth = { configured: true, async refresh() { llamadas++; throw new Error("mp_oauth_500"); } };
  for (let i = 0; i < 3; i++) assert.equal((await resolveMp({ stores: s, oauth, secret: SECRETO, now })).source, "oauth");
  assert.equal(llamadas, 1);
  await resolveMp({ stores: s, oauth, secret: SECRETO, now: now + 11 * 60 * 1000 });
  assert.equal(llamadas, 2);
});
