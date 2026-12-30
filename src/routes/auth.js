import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { AdminUser } from "../models/AdminUser.js";
import { env } from "../config/env.js";
import { loginRateLimit } from "../middleware/rateLimits.js";
import { requireTeamUser } from "../middleware/requireAdmin.js";

const router = Router();
const loginSchema = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});

router.post("/login",loginRateLimit, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_INPUT", message: "Enter a valid email and password." } });
  }
  const user = await AdminUser.findOne({ email: parsed.data.email, active: true }).select("+passwordHash");
  const passwordMatches = user ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;
  if (!user || !passwordMatches) {
    return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
  }
  const accessToken = jwt.sign(
    { role: user.role },
    env.JWT_ACCESS_SECRET,
    { subject: String(user._id), expiresIn: env.JWT_ACCESS_TTL, algorithm: "HS256" },
  );
  return response.json({
    accessToken,
    tokenType: "Bearer",
    expiresIn: env.JWT_ACCESS_TTL,
    admin: { id: String(user._id), email: user.email, role: user.role },
  });
});

router.get("/me", requireTeamUser, async (request, response) => {
  const user = await AdminUser.findById(request.admin.id).select("email role").lean();
  return response.json({ admin: { id: String(user._id), email: user.email, role: user.role } });
});

export default router;
