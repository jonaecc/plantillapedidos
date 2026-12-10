// Conexión de la cuenta de Mercado Pago de cada negocio con UNA aplicación compartida (OAuth).
// El dueño de la aplicación carga MP_CLIENT_ID y MP_CLIENT_SECRET en cada sitio; cada negocio toca
// "Conectar con Mercado Pago", autoriza la aplicación y el sistema guarda SU token (cifrado) para cobrar en SU cuenta.
import { APP_ID } from "../app.mjs";
import { makeMp } from "./mp-client.mjs";

const AUTH_URL = "https://auth.mercadopago.com/authorization";
const TOKEN_URL = "https://api.mercadopago.com/oauth/token";
export const CONN_KEY = "mp_connection"; // en el almacén "config"
const STATE_PREFIX = "oauthstate_"; // en el almacén "limites": un código de un solo uso por intento de conexión
const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_BEFORE_MS = 7 * 24 * 3600 * 1000; // se renueva el token cuando faltan menos de 7 días
const RETRY_REFRESH_MS = 10 * 60 * 1000; // si la renovación falla, no se insiste en cada cobro
export const CALLBACK_PATH = "/api/mp/oauth/callback";

const b64 = (buf) => Buffer.from(buf).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(String(s), "base64"));
const b64url = (buf) => Buffer.from(buf).toString("base64url");

// ---------- Cliente OAuth ----------
export function makeOAuth({ clientId = "", clientSecret = "", fetchImpl = globalThis.fetch } = {}) {
  const configured = /^\d{3,20}$/.test(String(clientId)) && String(clientSecret).length >= 16;
  async function token(params) {
    const r = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...params }),
      signal: AbortSignal.timeout(8000),
    });
    let j = {};
    try { j = JSON.parse(await r.text()); } catch { /* sin cuerpo */ }
    if (!r.ok || typeof j.access_token !== "string" || j.access_token.length < 20) throw new Error("mp_oauth_" + r.status);
    return {
      accessToken: j.access_token,
      refreshToken: typeof j.refresh_token === "string" ? j.refresh_token : "",
      expiresAt: Date.now() + Math.max(60, Number(j.expires_in) || 180 * 24 * 3600) * 1000,
      userId: j.user_id != null ? String(j.user_id) : "",
    };
  }
  return {
    configured,
    authUrl: (redirectUri, state) =>
      `${AUTH_URL}?` + new URLSearchParams({ client_id: String(clientId), response_type: "code", platform_id: "mp", state, redirect_uri: redirectUri }),
    exchange: (code, redirectUri) => token({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
    refresh: (refreshToken) => token({ grant_type: "refresh_token", refresh_token: refreshToken }),
  };
}

// ---------- Token guardado, cifrado (AES-GCM, clave derivada del client_secret) ----------
async function key(secret) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${APP_ID}-mp-conexion:` + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function saveConnection(stores, secret, conn) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret), new TextEncoder().encode(JSON.stringify(conn)));
  await stores.config.setJSON(CONN_KEY, { v: 1, iv: b64(iv), data: b64(new Uint8Array(data)) });
}
export async function loadConnection(stores, secret) {
  const rec = await stores.config.get(CONN_KEY, { type: "json" });
  if (!rec?.iv || !rec?.data) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(rec.iv) }, await key(secret), unb64(rec.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null; // clave distinta o dato dañado: hay que volver a conectar
  }
}
export const deleteConnection = (stores) => stores.config.delete(CONN_KEY);

// Lo mismo, pero con la "versión" (etag) de lo guardado: permite guardar solo si nadie cambió la conexión en el medio.
async function loadConnectionV(stores, secret) {
  const cur = await stores.config.getWithMetadata(CONN_KEY, { type: "json" });
  if (!cur?.data?.iv || !cur?.data?.data) return { conn: null, etag: null };
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(cur.data.iv) }, await key(secret), unb64(cur.data.data));
    return { conn: JSON.parse(new TextDecoder().decode(plain)), etag: cur.etag };
  } catch {
    return { conn: null, etag: null };
  }
}
// Devuelve el etag nuevo, o null si la conexión ya había cambiado.
async function saveConnectionIf(stores, secret, conn, etag) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret), new TextEncoder().encode(JSON.stringify(conn)));
  const res = await stores.config.setJSON(CONN_KEY, { v: 1, iv: b64(iv), data: b64(new Uint8Array(data)) }, { onlyIfMatch: etag });
  return res?.modified === false ? null : (res?.etag ?? "");
}

// ---------- Qué cuenta de Mercado Pago usar en este cobro ----------
// Primero la cuenta conectada por OAuth; si no hay, el MP_ACCESS_TOKEN cargado en Netlify (cuenta propia).
export async function resolveMp({ stores, oauth, secret = "", envToken = "", fetchImpl = globalThis.fetch, now = Date.now() }) {
  let needsReconnect = false;
  if (oauth?.configured) {
    let { conn, etag } = await loadConnectionV(stores, secret);
    if (conn && conn.expiresAt - now < REFRESH_BEFORE_MS && conn.refreshToken && now - (conn.lastTry || 0) > RETRY_REFRESH_MS) {
      // Dos cobros a la vez no pueden renovar los dos (Mercado Pago entrega un refresh token nuevo en cada renovación y hay que
      // guardar el último): primero se "reserva" la renovación anotando el intento; solo quien lo logra renueva.
      // Si la renovación falla, ya queda anotado el intento y no se insiste hasta pasados 10 minutos.
      const reservada = { ...conn, lastTry: now };
      const etag2 = await saveConnectionIf(stores, secret, reservada, etag);
      if (etag2 !== null) {
        conn = reservada;
        try {
          const r = await oauth.refresh(conn.refreshToken);
          const nueva = { ...conn, ...r, refreshToken: r.refreshToken || conn.refreshToken, userId: r.userId || conn.userId, lastTry: 0 };
          // Se guarda solo si nadie cambió la conexión mientras tanto (por ejemplo, se desconectó o se volvió a conectar la cuenta)
          if ((await saveConnectionIf(stores, secret, nueva, etag2)) !== null) conn = nueva;
        } catch { /* queda anotado el intento: se reintenta más tarde */ }
      } else {
        conn = (await loadConnection(stores, secret)) ?? conn; // otro cobro ya la está renovando: se sigue con lo guardado
        // Si el token ya venció, se espera un momento a que termine de renovar quien la reservó
        for (let i = 0; i < 5 && conn && conn.expiresAt <= now; i++) {
          await new Promise((ok) => setTimeout(ok, 400));
          conn = (await loadConnection(stores, secret)) ?? conn;
          if (conn.expiresAt > now) break;
        }
      }
    }
    if (conn) {
      if (conn.expiresAt > now) {
        return { ...makeMp(conn.accessToken, fetchImpl), source: "oauth", userId: conn.userId || "", expiresAt: conn.expiresAt, needsReconnect: false };
      }
      needsReconnect = true;
    }
  }
  if (envToken) return { ...makeMp(envToken, fetchImpl), source: "token", userId: "", expiresAt: 0, needsReconnect: false };
  return { ...makeMp("", fetchImpl), source: null, userId: "", expiresAt: 0, needsReconnect };
}

// Para las funciones de Netlify: arma el cliente OAuth y la cuenta a usar según las variables de entorno.
export async function mpFromEnv(stores, env, fetchImpl = globalThis.fetch) {
  const clientSecret = env.get("MP_CLIENT_SECRET") || "";
  const oauth = makeOAuth({ clientId: env.get("MP_CLIENT_ID") || "", clientSecret, fetchImpl });
  const mp = await resolveMp({ stores, oauth, secret: clientSecret, envToken: env.get("MP_ACCESS_TOKEN") || "", fetchImpl });
  return { mp, oauth, secret: clientSecret };
}

// ---------- Conectar: paso 1 (el panel pide la dirección de autorización) ----------
export async function startConnect(stores, oauth, redirectUri, now = Date.now()) {
  const { limites } = stores;
  // limpieza de intentos viejos
  const { blobs = [] } = await limites.list({ prefix: STATE_PREFIX });
  for (const b of blobs) {
    const rec = await limites.get(b.key, { type: "json" });
    if (!rec || rec.exp < now) await limites.delete(b.key);
  }
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  await limites.setJSON(STATE_PREFIX + state, { exp: now + STATE_TTL_MS });
  return oauth.authUrl(redirectUri, state);
}

// ---------- Conectar: paso 2 (Mercado Pago vuelve acá con el código) ----------
// No usa la sesión del panel (viene de otro sitio): el "state" de un solo uso prueba que el intento lo inició el panel.
export function createOauthCallbackHandler(stores, { oauth, secret = "", siteUrl = "" } = {}) {
  return async (req) => {
    const url = new URL(req.url);
    const origin = (siteUrl || url.origin).replace(/\/$/, "");
    const back = (resultado) =>
      new Response(null, { status: 302, headers: { location: `${origin}/admin/?mp=${resultado}#/ajustes`, "cache-control": "no-store" } });
    if (req.method !== "GET") return new Response(null, { status: 405 });
    if (!oauth?.configured) return back("error");

    const state = url.searchParams.get("state") || "";
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(state)) return back("estado");
    const rec = await stores.limites.get(STATE_PREFIX + state, { type: "json" });
    await stores.limites.delete(STATE_PREFIX + state); // un solo uso, aunque falle lo que sigue
    if (!rec || rec.exp < Date.now()) return back("estado");

    const code = url.searchParams.get("code") || "";
    if (url.searchParams.get("error") || !code) return back("cancelado");
    try {
      const conn = await oauth.exchange(code, origin + CALLBACK_PATH);
      await saveConnection(stores, secret, { ...conn, connectedAt: Date.now(), lastTry: 0 });
      return back("ok");
    } catch {
      return back("error");
    }
  };
}
