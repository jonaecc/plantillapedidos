import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReminderEmail, runDailyReminder } from "../netlify/lib/reminders.mjs";
import { loadConfig, loadProducts } from "../netlify/lib/data.mjs";
import { createOrder } from "../netlify/lib/pedido.mjs";
import { validateOrder } from "../public/shared/rules.mjs";
import { CONFIG, fakeStores, seed } from "./helpers.mjs";

// Lunes 2 de marzo de 2026 a las 21 hs de Argentina: el aviso es para el martes 3
const NOW = new Date("2026-03-02T21:00:00-03:00");

async function setup(rem = { enabled: true, email: "yo@negocio.com", hour: 20 }) {
  const stores = fakeStores();
  await seed(stores, { reminders: rem });
  const [cfg, products] = [await loadConfig(stores), await loadProducts(stores)];
  const add = async (extra) => {
    const { value, error } = validateOrder({ modo: "retiro", date: "2026-03-03", franja: "manana01", name: "Ana", phone: "2944123456", metodo: "efectivo", items: [{ pid: "pmedia01", qty: 2 }], ...extra }, cfg, products, { manual: true, km: 2, now: new Date("2026-03-02T10:00:00-03:00") });
    assert.equal(error, undefined);
    return createOrder(stores, cfg, products, value, { source: "manual" });
  };
  const sent = [];
  const mailer = { configured: true, send: async (m) => sent.push(m) };
  return { stores, add, sent, mailer, cfg };
}

test("manda un solo correo por día, con lo que hay que preparar y la lista de pedidos", async () => {
  const { stores, add, sent, mailer } = await setup();
  await add();
  await add({ name: "Juan", modo: "envio", direccion: "Mitre 456", franja: "tarde001", items: [{ pid: "ptorta01", qty: 1, opts: [{ g: "Sabor", c: "Frutilla" }] }] });
  const r = await runDailyReminder(stores, { mailer, now: NOW, siteUrl: "https://tienda.ar" });
  assert.deepEqual(r, { enviado: true, pedidos: 2 });
  assert.match(sent[0].subject, /Mañana tenés 2 pedidos/);
  assert.match(sent[0].text, /2× Medialunas x12/);
  assert.match(sent[0].text, /1× Torta {2}\(1 Frutilla\)/);
  assert.match(sent[0].text, /Envío a Mitre 456 \(2 km\)/);
  assert.match(sent[0].text, /tienda\.ar\/admin\/#\/produccion/);
  assert.equal((await runDailyReminder(stores, { mailer, now: NOW })).motivo, "ya enviado");
  assert.equal(sent.length, 1);
});

test("no manda antes de la hora, sin activar, sin clave o sin pedidos", async () => {
  const a = await setup();
  assert.equal((await runDailyReminder(a.stores, { mailer: a.mailer, now: new Date("2026-03-02T15:00:00-03:00") })).motivo, "todavía no es la hora");
  assert.equal((await runDailyReminder(a.stores, { mailer: { configured: false }, now: NOW })).motivo, "falta RESEND_API_KEY");
  assert.equal((await runDailyReminder(a.stores, { mailer: a.mailer, now: NOW })).motivo, "sin pedidos para mañana");
  const b = await setup({ enabled: false });
  assert.equal((await runDailyReminder(b.stores, { mailer: b.mailer, now: NOW })).motivo, "desactivado");
});

test("si el envío falla, lo vuelve a intentar la hora siguiente", async () => {
  const { stores, add } = await setup();
  await add();
  const roto = { configured: true, send: async () => { throw new Error("caído"); } };
  await assert.rejects(runDailyReminder(stores, { mailer: roto, now: NOW }));
  const sent = [];
  assert.equal((await runDailyReminder(stores, { mailer: { configured: true, send: async (m) => sent.push(m) }, now: NOW })).enviado, true);
});

test("el correo marca lo que falta pagar o cobrar", () => {
  const cfg = { salon: "X" };
  const o = (status, pagado) => ({ code: "ABCDEF", name: "Ana", phone: "1", modo: "retiro", status, franja: { desde: "10:00", hasta: "13:00" }, items: [{ pid: "a", n: "Pan", qty: 1, opts: [] }], total: 1000, pago: { pagado } });
  assert.match(buildReminderEmail({ cfg, date: "2026-03-03", pedidos: [o("pendiente", 0)] }).text, /FALTA EL PAGO/);
  assert.match(buildReminderEmail({ cfg, date: "2026-03-03", pedidos: [o("confirmado", 0)] }).text, /cobrar \$1\.000/);
  assert.match(buildReminderEmail({ cfg, date: "2026-03-03", pedidos: [o("confirmado", 1000)] }).text, /pagado/);
});
