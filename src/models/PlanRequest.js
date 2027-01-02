import mongoose from "mongoose";

const planItemSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true, trim: true, maxlength: 100 },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    estimatedPrice: { type: Number, required: true, min: 0, max: 100000000 },
    pricePeriod: { type: String, enum: ["once", "day", "perGuest"], default: "once" },
  },
  { _id: false },
);

const progressUpdateSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true, trim: true, maxlength: 100 },
    itemName: { type: String, required: true, trim: true, maxlength: 160 },
    percent: { type: Number, required: true, min: 0, max: 100 },
    note: { type: String, required: true, trim: true, maxlength: 500 },
    updatedBy: {
      id: { type: String, required: true },
      email: { type: String, required: true, trim: true, lowercase: true },
      role: { type: String, enum: ["admin", "manager", "staff"], required: true },
    },
    updatedAt: { type: Date, default: Date.now, required: true },
  },
  { _id: true },
);

const planRequestSchema = new mongoose.Schema(
  {
    planToken: { type: String, required: true, unique: true, immutable: true, trim: true, uppercase: true, index: true },
    customer: {
      name: { type: String, required: true, trim: true, maxlength: 100 },
      phone: { type: String, required: true, trim: true, maxlength: 30 },
      email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
      emailVerified: { type: Boolean, default: false },
    },
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerAccount", default: null },
    eventLocation: { type: String, required: true, trim: true, maxlength: 120 },
    weddingDate: { type: String, required: true },
    guests: { type: Number, required: true, min: 1, max: 10000 },
    budget: { type: Number, required: true, min: 0, max: 1000000000 },
    items: { type: [planItemSchema], required: true, validate: (items) => items.length > 0 && items.length <= 100 },
    estimatedTotal: { type: Number, required: true, min: 0, max: 1000000000 },
    notes: { type: String, trim: true, maxlength: 2000, default: "" },
    status: { type: String, enum: ["new", "contacted", "quoted", "start", "booked", "completed", "closed"], default: "new", index: true },
    progressUpdates: { type: [progressUpdateSchema], default: [] },
  },
  { timestamps: true },
);

planRequestSchema.index({ createdAt: -1, _id: -1 });
planRequestSchema.index({ "customer.email": 1, createdAt: -1 });

export const PlanRequest = mongoose.model("PlanRequest", planRequestSchema);
