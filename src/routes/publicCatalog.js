import { Router } from "express";
import { CatalogItem } from "../models/CatalogItem.js";

const router = Router();
const catalogTypes = new Set(["venue", "dress", "service"]);

router.get("/", async (request, response) => {
  const requestedType = request.query.type;
  if (requestedType && !catalogTypes.has(requestedType)) {
    return response.status(400).json({ error: { code: "INVALID_CATALOG_TYPE", message: "Choose venue, dress or service." } });
  }

  const filter = { active: true, ...(requestedType ? { type: requestedType } : {}) };
  const items = await CatalogItem.find(filter)
    .select("type name slug description imageUrl active details")
    .sort({ type: 1, name: 1 })
    .lean();
  return response.json({ items: items.map((item) => ({ ...item, _id: String(item._id) })) });
});

export default router;