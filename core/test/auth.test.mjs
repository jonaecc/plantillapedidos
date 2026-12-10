// Ingreso al panel (sesión y bloqueo). Compatibilidad: la cookie y la firma tienen que seguir siendo EXACTAMENTE las de antes,
// para que al actualizar un negocio ya publicado nadie quede afuera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { APP_ID } from "../../app.mjs";
import {
  checkPassword, claimStep, clearFails, hasSession, loadTwoFa, lockState, makeCookie, MAX_FAILS, panelEnabled, refundAttempt, registerFail,
  reserveAttempt, saveTwoFa,
} from "../auth.mjs";

const TOKEN = "clave-del-panel-de-prueba-123";
const reqCon = (cookie) => new Request("http://x/api/admin/config", { headers: cookie ? { cookie } : {} });
const valor = (setCookie) => setCookie.split(";")[0];
// Almacén en memoria con la misma interfaz que Netlify Blobs, incluidas las escrituras condicionales (etag)
const memoria = () => {
  const m = new Map(); // clave → { v, e }
  let n = 0;
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k).v) : null),
    getWithMetadata: async (k) => (m.has(k) ? { data: structuredClone(m.get(k).v), etag: m.get(k).e } : null),
    setJSON: async (k, v, o = {}) => {
      if (o.onlyIfNew && m.has(k)) return { modified: false };
      if (o.onlyIfMatch && m.get(k)?.e !== o.onlyIfMatch) return { modified: false };
      m.set(k, { v: structuredClone(v), e: `"e${++n}"` });
      return { modified: true };
    },
    delete: async (k) => void m.delete(k),
  };
};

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

test("intentos fallidos que llegan a la vez se cuentan todos (no se puede esquivar el bloqueo con una ráfaga)", async () => {
  const limites = memoria(), now = 1_000_000;
  await Promise.all(Array.from({ length: 50 }, () => registerFail(limites, "2.2.2.2", now)));
  const s = await lockState(limites, "2.2.2.2", now);
  assert.equal(s.fails, 50);
  assert.equal(s.locked, true);
});

test("reservar intentos a la vez: solo se dejan evaluar los permitidos y el resto queda bloqueado", async () => {
  const limites = memoria(), now = 1_000_000;
  const rs = await Promise.all(Array.from({ length: 50 }, () => reserveAttempt(limites, "3.3.3.3", now)));
  assert.equal(rs.filter((r) => !r.locked).length, MAX_FAILS);
  assert.equal(rs.filter((r) => r.locked).length, 50 - MAX_FAILS);
  assert.equal((await lockState(limites, "3.3.3.3", now)).fails, MAX_FAILS, "los bloqueados no suman");
});

test("devolver un intento: vuelve al estado anterior, incluso si ese intento era el que bloqueaba", async () => {
  const limites = memoria(), now = 1_000_000;
  for (let i = 0; i < MAX_FAILS - 1; i++) await registerFail(limites, "5.5.5.5", now);
  const r = await reserveAttempt(limites, "5.5.5.5", now); // el intento que activa el bloqueo
  assert.equal((await lockState(limites, "5.5.5.5", now)).locked, true);
  await refundAttempt(limites, "5.5.5.5", r);
  const s = await lockState(limites, "5.5.5.5", now);
  assert.equal(s.fails, MAX_FAILS - 1);
  assert.equal(s.locked, false);
});

test("un código del segundo paso se puede usar una sola vez, aunque lleguen dos a la vez", async () => {
  const stores = { config: memoria() };
  await saveTwoFa(stores, { secret: "ABCDEFGHIJKLMNOP", lastStep: 10, since: 1 });
  const rs = await Promise.all([claimStep(stores, 11), claimStep(stores, 11), claimStep(stores, 11)]);
  assert.equal(rs.filter(Boolean).length, 1);
  assert.equal((await loadTwoFa(stores)).lastStep, 11);
  assert.equal(await claimStep(stores, 11), false);
  assert.equal(await claimStep(stores, 10), false);
  assert.equal(await claimStep(stores, 12), true);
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
