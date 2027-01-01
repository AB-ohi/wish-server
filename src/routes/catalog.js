import { createHash, randomUUID } from "node:crypto";
import express, { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { CatalogItem } from "../models/CatalogItem.js";

const router = Router();
const stringField = (maximum) => z.string().trim().min(1).max(maximum);
const commonFields = {
  name: stringField(120),
  description: stringField(240),
  imageUrl: z.string().trim().min(1).max(1200).refine((value) => value.startsWith("https://res.cloudinary.com/") || /^\/api\/admin\/catalog\/uploads\/[a-f0-9-]+\.(?:jpg|png|webp)$/i.test(value)),
  imagePublicId: z.string().trim().min(1).max(240).optional(),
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
  while (await CatalogItem.exists({ type, slug: candidate, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })) candidate = `${base}-${suffix++}`;
  return candidate;
}

function serialize(item) {
  const value = item.toObject ? item.toObject() : item;
  return { ...value, _id: String(value._id) };
}

function cloudinaryReady() {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function signCloudinaryParams(parameters) {
  const value = Object.keys(parameters).sort().map((key) => `${key}=${parameters[key]}`).join("&");
  return createHash("sha1").update(`${value}${env.CLOUDINARY_API_SECRET}`).digest("hex");
}

function cloudinaryEndpoint(action) {
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/${action}`;
}

async function uploadImageToCloudinary(bytes, contentType, extension) {
  const parameters = {
    asset_folder: "wish/catalog",
    public_id: randomUUID(),
    timestamp: Math.floor(Date.now() / 1000),
  };
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: contentType }), `catalog-image.${extension}`);
  form.set("api_key", env.CLOUDINARY_API_KEY);
  for (const [key, value] of Object.entries(parameters)) form.set(key, String(value));
  form.set("signature", signCloudinaryParams(parameters));

  const upstream = await fetch(cloudinaryEndpoint("upload"), { method: "POST", body: form });
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok || !data.secure_url || !data.public_id) {
    throw new Error("Cloudinary could not store this image. Check the server Cloudinary settings and try again.");
  }
  return { imageUrl: data.secure_url, imagePublicId: data.public_id };
}

async function destroyCloudinaryImage(publicId) {
  if (!publicId) return;
  const parameters = { public_id: publicId, timestamp: Math.floor(Date.now() / 1000) };
  const form = new URLSearchParams({
    api_key: env.CLOUDINARY_API_KEY,
    ...Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, String(value)])),
    signature: signCloudinaryParams(parameters),
  });
  const upstream = await fetch(cloudinaryEndpoint("destroy"), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  if (!upstream.ok) throw new Error("Cloudinary image cleanup failed.");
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
  if (!cloudinaryReady()) {
    return response.status(503).json({ error: { code: "CLOUDINARY_NOT_CONFIGURED", message: "Add the Cloudinary credentials to the Wish API environment before uploading images." } });
  }
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[contentType];
  try {
    const image = await uploadImageToCloudinary(bytes, contentType, extension);
    return response.status(201).json(image);
  } catch {
    return response.status(502).json({ error: { code: "CLOUDINARY_UPLOAD_FAILED", message: "Cloudinary could not store this image. Check the server settings and try again." } });
  }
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
  const previousImagePublicId = item.imagePublicId;
  const slug = await uniqueSlug(parsed.data.type, parsed.data.name, item._id);
  Object.assign(item, parsed.data, { slug });
  await item.save();
  if (previousImagePublicId && previousImagePublicId !== parsed.data.imagePublicId) {
    void destroyCloudinaryImage(previousImagePublicId).catch((error) => console.error("Cloudinary image cleanup failed", error?.name ?? "Error"));
  }
  return response.json({ item: serialize(item) });
});

router.delete("/:id", async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });
  const item = await CatalogItem.findById(request.params.id);
  if (!item) return response.status(404).json({ error: { code: "CATALOG_ITEM_NOT_FOUND", message: "Catalog item not found." } });
  await item.deleteOne();
  if (item.imagePublicId) {
    void destroyCloudinaryImage(item.imagePublicId).catch((error) => console.error("Cloudinary image cleanup failed", error?.name ?? "Error"));
  }
  return response.json({ ok: true });
});

export default router;