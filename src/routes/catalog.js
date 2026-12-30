import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import express, { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { CatalogItem } from "../models/CatalogItem.js";

const router = Router();
const uploadDirectory = fileURLToPath(new URL("../../uploads/", import.meta.url));
const stringField = (maximum) => z.string().trim().min(1).max(maximum);
const commonFields = {
  name: stringField(120),
  description: stringField(240),
  imageUrl: stringField(1200),
  active: z.boolean().default(true),
};
const venueDetails = z.object({
  location: stringField(180),
  capacity: stringField(100),
  price: stringField(100),
  venueType: z.enum(["Indoor", "Outdoor", "Indoor & outdoor"]),
  amenities: z.array(stringField(80)).max(30).default([]),
});
const dressDetails = z.object({
  collection: z.enum(["female", "male"]),
  priceAmount: z.number().min(0).max(100000000),
  pricePeriod: z.enum(["day", "event", "item"]),
  fabric: stringField(160),
  colors: z.array(stringField(60)).max(30).default([]),
});
const serviceDetails = z.object({
  serviceType: z.enum(["planning", "venue-booking", "makeup", "photography", "catering", "decoration", "entertainment", "cakes", "mehendi", "invitations", "transport", "accommodation", "attire", "other"]).default("other"),
  longDescription: stringField(3000),
  attributes: z.record(z.string(), z.string().trim().max(250)).default({}),
  packages: z.array(z.object({
    name: stringField(100),
    price: stringField(100),
    features: z.array(stringField(180)).min(1).max(30),
  })).min(1).max(30),
});
const itemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("venue"), ...commonFields, details: venueDetails }),
  z.object({ type: z.literal("dress"), ...commonFields, details: dressDetails }),
  z.object({ type: z.literal("service"), ...commonFields, details: serviceDetails }),
]);

function slugify(value) {
  return value.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 130) || `catalog-${randomUUID().slice(0, 8)}`;
}

async function uniqueSlug(type, name, excludeId) {
  const base = slugify(name);
  let candidate = base;
  let suffix = 2;
  while (await CatalogItem.exists({ type, slug: candidate, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}

function serialize(item) {
  const value = item.toObject ? item.toObject() : item;
  return { ...value, _id: String(value._id) };
}

function hasValidImageSignature(type, bytes) {
  if (type === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  return false;
}

router.use(requireAdmin);

router.post("/upload", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }), async (request, response) => {
  const contentType = request.get("content-type")?.split(";")[0].trim().toLowerCase();
  const bytes = request.body;
  if (!Buffer.isBuffer(bytes) || !bytes.length || !hasValidImageSignature(contentType, bytes)) {
    return response.status(400).json({ error: { code: "INVALID_IMAGE", message: "Upload a valid JPG, PNG or WebP image." } });
  }
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[contentType];
  const filename = `${randomUUID()}.${extension}`;
  await mkdir(uploadDirectory, { recursive: true });
  await writeFile(new URL(filename, `file://${uploadDirectory.replaceAll("\\", "/")}/`), bytes, { flag: "wx" });
  return response.status(201).json({ imageUrl: `/uploads/${filename}` });
});

router.get("/", async (request, response) => {
  const filter = ["venue", "dress", "service"].includes(request.query.type) ? { type: request.query.type } : {};
  const items = await CatalogItem.find(filter).sort({ updatedAt: -1 }).lean();
  return response.json({ items: items.map(serialize) });
});

router.post("/", async (request, response) => {
  const parsed = itemSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: { code: "INVALID_CATALOG_ITEM", message: "Complete the required fields for this catalog item." } });
  const slug = await uniqueSlug(parsed.data.type, parsed.data.name);
  const item = await CatalogItem.create({ ...parsed.data, slug });
  return response.status(201).json({ item: serialize(item) });
});

router.patch("/:id", async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });
  const item = await CatalogItem.findById(request.params.id);
  if (!item) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });

  if (Object.keys(request.body || {}).length === 1 && typeof request.body.active === "boolean") {
    item.active = request.body.active;
    await item.save();
    return response.json({ item: serialize(item) });
  }

  const parsed = itemSchema.safeParse({ ...item.toObject(), ...request.body });
  if (!parsed.success) return response.status(400).json({ error: { code: "INVALID_CATALOG_ITEM", message: "Complete the required fields for this catalog item." } });
  const slug = await uniqueSlug(parsed.data.type, parsed.data.name, item._id);
  Object.assign(item, parsed.data, { slug });
  await item.save();
  return response.json({ item: serialize(item) });
});

router.delete("/:id", async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });
  const item = await CatalogItem.findByIdAndDelete(request.params.id);
  if (!item) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });
  return response.json({ ok: true });
});

export default router;