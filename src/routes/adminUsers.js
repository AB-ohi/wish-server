import { Router } from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { AdminUser } from "../models/AdminUser.js";
import { requireAdmin } from "../middleware/requireAdmin.js";

const router = Router();
const createSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((value) => value.trim().toLowerCase()),
  password: z.string().min(12).max(128),
  role: z.enum(["admin", "staff"]),
});
const updateSchema = z
  .object({
    role: z.enum(["admin", "staff"]).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => value.role !== undefined || value.active !== undefined);

router.use(requireAdmin);

router.get("/", async (_request, response) => {
  const users = await AdminUser.find()
    .select("email role active createdAt")
    .sort({ createdAt: -1 })
    .lean();
  return response.json({ users });
});

router.post("/", async (request, response) => {
  const parsed = createSchema.safeParse(request.body);
  if (!parsed.success) {
    return response
      .status(400)
      .json({
        error: {
          code: "INVALID_TEAM_USER",
          message:
            "Enter a valid email, a password of at least 12 characters, and a role.",
        },
      });
  }
  const email = parsed.data.email;
  if (await AdminUser.exists({ email })) {
    return response
      .status(409)
      .json({
        error: {
          code: "EMAIL_IN_USE",
          message: "A team account with this email already exists.",
        },
      });
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const user = await AdminUser.create({
    email,
    passwordHash,
    role: parsed.data.role,
  });
  return response
    .status(201)
    .json({
      user: {
        _id: String(user._id),
        email: user.email,
        role: user.role,
        active: user.active,
        createdAt: user.createdAt,
      },
    });
});

router.patch("/:id", async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) {
    return response
      .status(404)
      .json({
        error: {
          code: "TEAM_USER_NOT_FOUND",
          message: "Team account not found.",
        },
      });
  }
  const parsed = updateSchema.safeParse(request.body);
  if (!parsed.success) {
    return response
      .status(400)
      .json({
        error: {
          code: "INVALID_TEAM_UPDATE",
          message: "Choose a valid role or account state.",
        },
      });
  }
  if (
    String(request.params.id) === request.admin.id &&
    (parsed.data.role || parsed.data.active === false)
  ) {
    return response
      .status(400)
      .json({
        error: {
          code: "SELF_CHANGE_BLOCKED",
          message:
            "You cannot change your own role or disable your own account.",
        },
      });
  }
  const target = await AdminUser.findById(request.params.id).select(
    "email role active",
  );
  if (!target)
    return response
      .status(404)
      .json({
        error: {
          code: "TEAM_USER_NOT_FOUND",
          message: "Team account not found.",
        },
      });
  const removesActiveAdmin =
    target.role === "admin" &&
    target.active &&
    ((parsed.data.role && parsed.data.role !== "admin") ||
      parsed.data.active === false);
  if (
    removesActiveAdmin &&
    (await AdminUser.countDocuments({ role: "admin", active: true })) <= 1
  ) {
    return response
      .status(409)
      .json({
        error: {
          code: "LAST_ADMIN",
          message: "At least one active admin account must remain.",
        },
      });
  }
  Object.assign(target, parsed.data);
  await target.save();
  return response.json({
    user: {
      _id: String(target._id),
      email: target.email,
      role: target.role,
      active: target.active,
    },
  });
});

export default router;
