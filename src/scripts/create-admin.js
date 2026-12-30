import bcrypt from "bcryptjs";
import { env } from "../config/env.js";
import { connectDatabase, closeDatabase } from "../config/database.js";
import { AdminUser } from "../models/AdminUser.js";

if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
  console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD in .env before creating the first admin.");
  process.exit(1);
}

await connectDatabase();

try {
  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const existing = await AdminUser.exists({ email });
  if (existing) throw new Error("An admin with this email already exists.");

  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 12);
  await AdminUser.create({ email, passwordHash, role: "admin" });
  console.info("Admin account created for " + email);
} catch (error) {
  console.error("Admin creation failed:", error.message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
