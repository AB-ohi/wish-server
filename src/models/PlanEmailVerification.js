import mongoose from "mongoose";

const planEmailVerificationSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, unique: true, maxlength: 254 },
    challengeId: { type: String, required: true, unique: true, index: true },
    codeHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0, min: 0, max: 5 },
    verifiedAt: { type: Date, default: null },
    consumedAt: { type: Date, default: null },
    lastSentAt: { type: Date, required: true },
    windowStartedAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1, min: 1, max: 3 },
  },
  { timestamps: true },
);

planEmailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PlanEmailVerification = mongoose.model("PlanEmailVerification", planEmailVerificationSchema, "planemailverifications");
