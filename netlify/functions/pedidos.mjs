import { getStore } from "@netlify/blobs";
import { createHandler } from "../lib/handler.mjs";
import { mpFromEnv } from "../../core/mp-oauth.mjs";
import { makeStores } from "../lib/stores.mjs";

export const config = {
  path: "/api/pedidos",
  // Límite por visitante (IP): frena el spam sin molestar a los clientes
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default async (req, context) => {
  const stores = makeStores(getStore);
  const { mp } = await mpFromEnv(stores, Netlify.env);
  return createHandler(stores, { mp, siteUrl: Netlify.env.get("SITE_URL") || "" })(req, context);
};
