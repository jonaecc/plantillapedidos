// Ingreso al panel (sesión y bloqueo). Compatibilidad: la cookie y la firma tienen que seguir siendo EXACTAMENTE las de antes,
// para que al actualizar un negocio ya publicado nadie quede afuera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { APP_ID } from "../../app.mjs";
import { checkPassword, clearFails, hasSession, lockState, makeCookie, MAX_FAILS, panelEnabled, registerFail } from "../auth.mjs";

const TOKEN = "clave-del-panel-de-prueba-123";
const reqCon = (cookie) => new Request("http://x/api/admin/config", { headers: cookie ? { cookie } : {} });
const valor = (setCookie) => setCookie.split(";")[0];
const memoria = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, setJSON: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) }; };

test("el panel queda cerrado sin clave o con una clave corta", () => {
  assert.equal(panelEnabled(""), false);
  assert.equal(panelEnabled("corta"), false);
  assert.equal(panelEnabled(TOKEN), true);
  assert.equal(checkPassword(TOKEN, TOKEN), true);
  assert.equal(checkPassword(TOKEN, "otra-cosa-distinta"), false);
  assert.equal(checkPassword("corta", "corta"), false);
});

test("la sesión vale con su cookie, vence a las 12 horas y no vale con otra clave", () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const c = valor(makeCookie(TOKEN, "", now));
  assert.equal(hasSession(reqCon(c), TOKEN, "", now + 1000), true);
  assert.equal(hasSession(reqCon(c), TOKEN, "", now + 12 * 3600 * 1000 + 2000), false);
  assert.equal(hasSession(reqCon(c), "otra-clave-del-panel-456", "", now + 1000), false);
  assert.equal(hasSession(reqCon(), TOKEN, "", now), false);
});

test("compatibilidad: la firma de la sesión se calcula como siempre (`<app>-session-key`)", () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const exp = Math.floor(now / 1000) + 12 * 3600;
  const secreto = createHmac("sha256", TOKEN).update(`${APP_ID}-session-key`).digest("hex");
  const firma = createHmac("sha256", secreto).update(`v1.${exp}`).digest().toString("base64url");
  assert.equal(valor(makeCookie(TOKEN, "", now)), `tx_session=${exp}.${firma}`);
  // con SESSION_SECRET se usa ese secreto, sin el nombre de la plantilla
  const sec2 = "secreto-de-sesion-largo-123";
  const firma2 = createHmac("sha256", sec2).update(`v1.${exp}`).digest().toString("base64url");
  assert.equal(valor(makeCookie(TOKEN, sec2, now)), `tx_session=${exp}.${firma2}`);
});

test("activar o desactivar el segundo paso (epoch) invalida las sesiones anteriores", () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const sin = valor(makeCookie(TOKEN, "", now));
  const con = valor(makeCookie(TOKEN, "", now, "77"));
  assert.equal(hasSession(reqCon(sin), TOKEN, "", now, "77"), false);
  assert.equal(hasSession(reqCon(con), TOKEN, "", now, "77"), true);
  assert.equal(hasSession(reqCon(con), TOKEN, "", now, ""), false);
});

test("bloqueo por intentos: bloquea cada MAX_FAILS fallos, cada tanda dura el doble y entrar bien lo limpia", async () => {
  const limites = memoria(), now = 1_000_000;
  for (let i = 1; i < MAX_FAILS; i++) assert.equal((await lockState(limites, "1.1.1.1", now)).locked, false, "todavía no bloquea"), await registerFail(limites, "1.1.1.1", now);
  await registerFail(limites, "1.1.1.1", now);
  const s1 = await lockState(limites, "1.1.1.1", now);
  assert.equal(s1.locked, true);
  assert.equal(s1.retryAfter, 15 * 60);
  assert.equal((await lockState(limites, "9.9.9.9", now)).locked, false, "otra conexión no se ve afectada");
  for (let i = 0; i < MAX_FAILS; i++) await registerFail(limites, "1.1.1.1", now + 16 * 60 * 1000);
  assert.equal((await lockState(limites, "1.1.1.1", now + 16 * 60 * 1000)).retryAfter, 30 * 60);
  await clearFails(limites, "1.1.1.1");
  assert.equal((await lockState(limites, "1.1.1.1", now)).locked, false);
});
