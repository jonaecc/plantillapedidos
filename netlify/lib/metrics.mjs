// Métricas simples para el panel, calculadas a partir de los pedidos.
import { addDays, dowOf, todayAR, waDigits } from "../../public/shared/rules.mjs";

const VENTA = ["confirmado", "listo", "entregado"]; // pedidos que cuentan como venta

export function computeMetrics(records, dias = 30, now = new Date()) {
  const hoy = todayAR(now);
  const desde = addDays(hoy, -dias + 1);
  const rango = records.filter((r) => r.date >= desde && r.date <= hoy);
  const ventas = rango.filter((r) => !r.archived && VENTA.includes(r.status));
  const total = ventas.reduce((s, r) => s + r.total, 0);

  const prods = new Map();
  for (const r of ventas) {
    for (const i of r.items) {
      const p = prods.get(i.pid) || { n: i.n, qty: 0, monto: 0 };
      p.qty += i.qty;
      p.monto += i.subtotal;
      prods.set(i.pid, p);
    }
  }
  const porDia = Array(7).fill(0);
  for (const r of ventas) porDia[dowOf(r.date)]++;

  // Clientes nuevos = su primer pedido (de todo lo que tenemos) cae dentro del período
  const primero = new Map();
  for (const r of records) {
    if (r.archived || !VENTA.includes(r.status)) continue;
    const k = waDigits(r.phone) || r.phone;
    if (!primero.has(k) || r.date < primero.get(k)) primero.set(k, r.date);
  }
  const clientesPeriodo = new Set(ventas.map((r) => waDigits(r.phone) || r.phone));
  const nuevos = [...clientesPeriodo].filter((k) => primero.get(k) >= desde).length;

  const cerrados = rango.filter((r) => ["entregado", "no_retiro"].includes(r.status));
  return {
    dias,
    desde,
    pedidos: ventas.length,
    ventas: total,
    ticket: ventas.length ? Math.round(total / ventas.length) : 0,
    envios: ventas.filter((r) => r.modo === "envio").length,
    web: ventas.filter((r) => r.source === "web").length,
    noRetiro: rango.filter((r) => r.status === "no_retiro").length,
    tasaNoRetiro: cerrados.length ? Math.round((rango.filter((r) => r.status === "no_retiro").length / cerrados.length) * 100) : null,
    sinPago: rango.filter((r) => r.cancelReason === "sin_pago").length,
    cancelados: rango.filter((r) => r.status === "cancelado" && r.cancelReason !== "sin_pago").length,
    metodos: ["mercadopago", "transferencia", "efectivo"].map((m) => ({ m, n: ventas.filter((r) => r.pago.metodo === m).length })),
    top: [...prods.values()].sort((a, b) => b.qty - a.qty).slice(0, 8),
    porDia,
    clientes: { total: clientesPeriodo.size, nuevos, recurrentes: clientesPeriodo.size - nuevos },
  };
}

// Pedidos esperando un pago que confirma quien administra (transferencias) o que quedó para revisar
export function pagosPendientes(records) {
  return records.filter((r) => !r.archived && r.status === "pendiente" && (r.pago.metodo === "transferencia" || r.pago.review));
}
