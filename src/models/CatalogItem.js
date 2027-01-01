import mongoose from "mongoose";

const catalogItemSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["venue", "dress", "service"], required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 150 },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    imageUrl: { type: String, required: true, trim: true, maxlength: 1200 },
    imagePublicId: { type: String, trim: true, maxlength: 240 },
    active: { type: Boolean, default: true },
    details: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

catalogItemSchema.index({ type: 1, slug: 1 }, { unique: true });

export const CatalogItem = mongoose.model("CatalogItem", catalogItemSchema, "catalogitems");