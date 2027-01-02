import mongoose from "mongoose";

const adminUserSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["admin", "manager", "staff"], default: "staff" },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const AdminUser = mongoose.model("AdminUser", adminUserSchema, "user");
