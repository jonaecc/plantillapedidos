// Códigos de 6 dígitos que cambian cada 30 segundos (Google Authenticator, Microsoft Authenticator, Authy, etc.).
// Estándar TOTP (RFC 6238). Sin dependencias: solo las funciones de cifrado que trae Node.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALFA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;
export const DIGITS = 6;
const VENTANA = 1; // se aceptan también el código anterior y el siguiente (por si el reloj del celular se atrasa o adelanta un poco)

export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += ALFA[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALFA[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALFA.indexOf(ch);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// Clave nueva: 20 bytes al azar (160 bits), escrita en letras y números para tipearla en la app
export const newSecret = () => base32Encode(randomBytes(20));

export function codeFor(secret, step, digits = DIGITS) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

// Devuelve el "paso" (período de 30 s) del código si es válido y no se usó antes; si no, null.
// lastStep evita que un mismo código sirva dos veces (por ejemplo, si alguien lo espió).
export function verifyCode(secret, given, { now = Date.now(), lastStep = -1 } = {}) {
  const code = String(given ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code) || !secret) return null;
  const actual = stepAt(now);
  let ok = null;
  for (let s = actual - VENTANA; s <= actual + VENTANA; s++) {
    const esperado = Buffer.from(codeFor(secret, s));
    // se revisan todos los pasos siempre, para no delatar cuál estuvo cerca
    if (timingSafeEqual(esperado, Buffer.from(code)) && s > lastStep && ok === null) ok = s;
  }
  return ok;
}

// Dirección que abre la app autenticadora directamente (en el celular) y agrega la cuenta
export const otpauthUrl = (secret, cuenta, emisor) =>
  `otpauth://totp/${encodeURIComponent(emisor)}:${encodeURIComponent(cuenta)}?` +
  new URLSearchParams({ secret, issuer: emisor, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SECONDS) });
