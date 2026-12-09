// Cliente de la API de Mercado Pago (crear cobro y consultar un pago). No sabe nada de pedidos, turnos ni reservas.
export function makeMp(accessToken, fetchImpl = globalThis.fetch) {
  const configured = typeof accessToken === "string" && accessToken.length >= 20;
  async function call(method, path, body) {
    const r = await fetchImpl("https://api.mercadopago.com" + path, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    let json = {};
    try { json = JSON.parse(await r.text()); } catch { /* respuesta sin cuerpo */ }
    return { status: r.status, ok: r.ok, body: json };
  }
  return {
    configured,
    // → { id, url } o lanza error
    async createPreference(preference) {
      const r = await call("POST", "/checkout/preferences", preference);
      if (!r.ok || !r.body?.init_point) throw new Error("mp_preference_" + r.status);
      return { id: r.body.id, url: r.body.init_point };
    },
    // → el pago, o null si no existe; lanza error si Mercado Pago no responde (para que el aviso se reintente)
    async getPayment(id) {
      const r = await call("GET", "/v1/payments/" + encodeURIComponent(id));
      if (r.status === 404 || r.status === 400) return null;
      if (!r.ok) throw new Error("mp_payment_" + r.status);
      return r.body;
    },
  };
}
