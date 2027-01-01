import mongoose from "mongoose";

const customerAccountSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, required: true, trim: true, maxlength: 30 },
    active: { type: Boolean, default: true },
    passwordHash: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

export const CustomerAccount = mongoose.model("CustomerAccount", customerAccountSchema, "customeraccounts");