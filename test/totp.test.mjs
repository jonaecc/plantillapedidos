import { test } from "node:test";
import assert from "node:assert/strict";
import { base32Decode, base32Encode, codeFor, newSecret, otpauthUrl, stepAt, verifyCode } from "../netlify/lib/totp.mjs";

// Claves de prueba oficiales del estándar RFC 6238 (secreto "12345678901234567890", código de 8 dígitos)
const RFC = base32Encode(Buffer.from("12345678901234567890"));

test("TOTP: coincide con los valores del estándar RFC 6238", () => {
  assert.equal(codeFor(RFC, Math.floor(59 / 30), 8), "94287082");
  assert.equal(codeFor(RFC, Math.floor(1111111109 / 30), 8), "07081804");
  assert.equal(codeFor(RFC, Math.floor(20000000000 / 30), 8), "65353130");
});

test("base32: ida y vuelta, y tolera espacios y minúsculas al tipear", () => {
  const s = newSecret();
  assert.match(s, /^[A-Z2-7]{32}$/);
  assert.deepEqual(base32Decode(s), base32Decode(s.toLowerCase().replace(/(.{4})/g, "$1 ")));
  assert.equal(base32Encode(base32Decode(s)), s);
});

test("verifyCode: acepta el código actual, el anterior y el siguiente; rechaza el resto", () => {
  const now = 1_700_000_000_000, s = newSecret(), st = stepAt(now);
  assert.equal(verifyCode(s, codeFor(s, st), { now }), st);
  assert.equal(verifyCode(s, codeFor(s, st - 1), { now }), st - 1);
  assert.equal(verifyCode(s, codeFor(s, st + 1), { now }), st + 1);
  assert.equal(verifyCode(s, codeFor(s, st + 2), { now }), null);
  assert.equal(verifyCode(s, codeFor(s, st - 2), { now }), null);
});

test("verifyCode: un código no se puede usar dos veces", () => {
  const now = 1_700_000_000_000, s = newSecret(), st = stepAt(now);
  const code = codeFor(s, st);
  assert.equal(verifyCode(s, code, { now, lastStep: st }), null);
  assert.equal(verifyCode(s, code, { now, lastStep: st - 1 }), st);
});

test("verifyCode: formatos raros no pasan", () => {
  const now = 1_700_000_000_000, s = newSecret();
  for (const v of ["", "123", "1234567", "abcdef", null, undefined, {}, [], "12345 6x", 123456]) assert.equal(verifyCode(s, v, { now }), null, String(v));
  assert.equal(verifyCode("", "123456", { now }), null);
  const c = codeFor(s, stepAt(now));
  assert.equal(verifyCode(s, c.slice(0, 3) + " " + c.slice(3), { now }), stepAt(now), "acepta '123 456' con espacio");
});

test("otpauthUrl: arma la dirección que abre la app", () => {
  const u = new URL(otpauthUrl("ABCDEFGH", "panel", "Mi Negocio"));
  assert.equal(u.protocol, "otpauth:");
  assert.equal(u.searchParams.get("secret"), "ABCDEFGH");
  assert.equal(u.searchParams.get("digits"), "6");
  assert.equal(u.searchParams.get("period"), "30");
});
