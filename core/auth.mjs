import { APP_ID } from "../app.mjs";
import { createHmac, createHash, timingSafeEqual } from "node:crypto";

export const COOKIE = "tx_session";
export const SESSION_SECONDS = 12 * 60 * 60; // la sesión dura 12 horas
export const MAX_FAILS = 5; // intentos fallidos antes de bloquear
const BASE_LOCK_MS = 15 * 60 * 1000; // 15 minutos, se duplica en cada nueva tanda de fallos
const MAX_LOCK_MS = 24 * 60 * 60 * 1000;

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

// Sin ADMIN_TOKEN (o con menos de 16 caracteres) el panel queda bloqueado.
export const panelEnabled = (adminToken) => typeof adminToken === "string" && adminToken.length >= 16;
export const checkPassword = (adminToken, given) => panelEnabled(adminToken) && safeEq(given ?? "", adminToken);

// La clave de firma sale de SESSION_SECRET o, si no existe, de la propia clave del panel:
// cambiar la clave cierra todas las sesiones abiertas.
function secretFor(adminToken, sessionSecret) {
  return sessionSecret && sessionSecret.length >= 16
    ? sessionSecret
    : createHmac("sha256", adminToken).update(`${APP_ID}-session-key`).digest("hex");
}
// "epoch" cambia cuando se activa o desactiva el segundo paso: todas las sesiones abiertas antes dejan de valer.
const sign = (secret, exp, epoch = "") => b64(createHmac("sha256", secret).update(epoch ? `v1.${exp}.${epoch}` : `v1.${exp}`).digest());

export function makeCookie(adminToken, sessionSecret, now = Date.now(), epoch = "") {
  const exp = Math.floor(now / 1000) + SESSION_SECONDS;
  const value = `${exp}.${sign(secretFor(adminToken, sessionSecret), exp, epoch)}`;
  return `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=${SESSION_SECONDS}`;
}
export const clearCookie = () => `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=0`;

export function hasSession(req, adminToken, sessionSecret, now = Date.now(), epoch = "") {
  if (!panelEnabled(adminToken)) return false;
  const raw = (req.headers.get("cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return false;
  const [exp, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!/^\d+$/.test(exp || "") || !sig) return false;
  if (Number(exp) * 1000 < now) return false;
  return safeEq(sig, sign(secretFor(adminToken, sessionSecret), exp, epoch));
}

// ---------- Bloqueo por intentos fallidos (por dispositivo/red, no por cuenta: así nadie puede dejar afuera a quien administra el negocio) ----------
const lockKey = (ip) => "login_" + createHash("sha256").update(String(ip || "noip")).digest("hex").slice(0, 32);

export async function lockState(limites, ip, now = Date.now()) {
  const rec = (await limites.get(lockKey(ip), { type: "json" })) || { fails: 0, until: 0 };
  return { ...rec, locked: rec.until > now, retryAfter: Math.max(0, Math.ceil((rec.until - now) / 1000)) };
}

const pausa = (i) => new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1)));
// Con cada MAX_FAILS fallos seguidos se bloquea, y cada tanda bloquea el doble que la anterior
const bloqueoHasta = (fails, now) => (fails % MAX_FAILS === 0 ? now + Math.min(BASE_LOCK_MS * 2 ** (fails / MAX_FAILS - 1), MAX_LOCK_MS) : null);

// Cuenta un intento fallido. Se guarda con escritura condicional: si llegan muchos intentos a la vez, se cuentan todos
// (antes se leía y se guardaba sin candado, y una ráfaga se contaba como un solo intento).
export async function registerFail(limites, ip, now = Date.now()) {
  const key = lockKey(ip);
  let ultimo = { fails: 0, until: 0 };
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const rec = cur?.data || { fails: 0, until: 0 };
    const fails = rec.fails + 1;
    const until = bloqueoHasta(fails, now) ?? rec.until;
    ultimo = { fails, until };
    const next = { fails, until, last: now };
    const res = cur ? await limites.setJSON(key, next, { onlyIfMatch: cur.etag }) : await limites.setJSON(key, next, { onlyIfNew: true });
    if (res?.modified !== false) return ultimo;
    await pausa(i);
  }
  await limites.setJSON(key, { ...ultimo, last: now }); // con muchísima actividad a la vez: se guarda igual, como antes
  return ultimo;
}

// Reserva un intento ANTES de evaluar la clave o el código, en un solo paso atómico: así una ráfaga de pedidos a la vez no puede
// evaluar más intentos de los permitidos (antes, todos se evaluaban y recién después se contaban). Si ya está bloqueado, no suma.
// Devuelve { locked, retryAfter } o { locked: false, fails, until, prevUntil } (guardar para poder devolver el intento).
export async function reserveAttempt(limites, ip, now = Date.now()) {
  const key = lockKey(ip);
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const rec = cur?.data || { fails: 0, until: 0 };
    if (rec.until > now) return { locked: true, retryAfter: Math.max(0, Math.ceil((rec.until - now) / 1000)) };
    const fails = rec.fails + 1;
    const until = bloqueoHasta(fails, now) ?? rec.until;
    const next = { fails, until, last: now };
    const res = cur ? await limites.setJSON(key, next, { onlyIfMatch: cur.etag }) : await limites.setJSON(key, next, { onlyIfNew: true });
    if (res?.modified !== false) return { locked: false, fails, until, prevUntil: rec.until };
    await pausa(i);
  }
  return { locked: true, retryAfter: 1 }; // demasiada gente a la vez: se frena (más seguro que dejar pasar)
}

// Devuelve un intento reservado que no era un error de quien ingresa (por ejemplo, la clave estaba bien y falta el código).
// Si ese intento había activado el bloqueo y nadie sumó después, el bloqueo también se deshace.
export async function refundAttempt(limites, ip, reserva) {
  const key = lockKey(ip);
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    if (!cur) return;
    const rec = cur.data;
    const solo = rec.fails === reserva.fails && rec.until === reserva.until;
    const next = { ...rec, fails: Math.max(0, rec.fails - 1), until: solo ? reserva.prevUntil : rec.until };
    const res = await limites.setJSON(key, next, { onlyIfMatch: cur.etag });
    if (res?.modified !== false) return;
    await pausa(i);
  }
}

export const clearFails = (limites, ip) => limites.delete(lockKey(ip));

// ---------- Segundo paso (app autenticadora) ----------
// La clave del segundo paso se guarda en el servidor (almacén "config"). Mientras se está activando, queda 10 minutos "pendiente".
export const GLOBAL_2FA = "__codigos_2fa__"; // contador de códigos mal escritos de TODAS las conexiones juntas
const PENDING_KEY = "twofa_pending";
export const loadTwoFa = async (stores) => {
  const r = await stores.config.get("twofa", { type: "json" });
  return r && typeof r.secret === "string" && r.secret ? r : null;
};
export const saveTwoFa = (stores, rec) => stores.config.setJSON("twofa", rec);
// Marca un código como usado de forma atómica: si dos ingresos llegan a la vez con el mismo código, solo uno lo consigue.
export async function claimStep(stores, step) {
  for (let i = 0; i < 12; i++) {
    const cur = await stores.config.getWithMetadata("twofa", { type: "json" });
    if (!cur?.data?.secret || (cur.data.lastStep ?? -1) >= step) return false;
    const res = await stores.config.setJSON("twofa", { ...cur.data, lastStep: step }, { onlyIfMatch: cur.etag });
    if (res?.modified !== false) return true;
    await pausa(i);
  }
  return false;
}
export const deleteTwoFa = (stores) => stores.config.delete("twofa");
export const savePending = (stores, secret, now = Date.now()) => stores.limites.setJSON(PENDING_KEY, { secret, exp: now + 10 * 60 * 1000 });
export const loadPending = async (stores, now = Date.now()) => {
  const r = await stores.limites.get(PENDING_KEY, { type: "json" });
  return r && r.exp > now && typeof r.secret === "string" ? r : null;
};
export const deletePending = (stores) => stores.limites.delete(PENDING_KEY);
