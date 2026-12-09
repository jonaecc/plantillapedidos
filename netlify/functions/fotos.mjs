import { getStore } from "@netlify/blobs";
import { createFotoHandler } from "../../core/fotos.mjs";
import { makeStores } from "../lib/stores.mjs";

export const config = {
  path: "/fotos/:id",
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default (req, context) => createFotoHandler(makeStores(getStore))(req, context);
