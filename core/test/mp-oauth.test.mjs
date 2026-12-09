// Conexión con la cuenta de Mercado Pago de cada negocio. Compatibilidad: lo ya guardado (cifrado) tiene que seguir pudiendo leerse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_ID } from "../../app.mjs";
import { CONN_KEY, deleteConnection, loadConnection, saveConnection } from "../mp-oauth.mjs";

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
