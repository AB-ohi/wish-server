import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { CustomerAccount } from "../models/CustomerAccount.js";
import { PlanRequest } from "../models/PlanRequest.js";
import { loginRateLimit, planRequestRateLimit } from "../middleware/rateLimits.js";
import { requireCustomerUser } from "../middleware/requireCustomer.js";

const router = Router();
const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  phone: z.string().trim().regex(/^[+0-9 ()-]{7,30}$/, "Enter a valid phone number."),
  password: z.string().min(10).max(128),
  planToken: z.string().trim().toUpperCase().regex(/^WISH-[A-F0-9]{16}$/).optional(),
});
const loginSchema = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});

router.post("/login", loginRateLimit, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_INPUT", message: "Enter a valid email and password." } });
  }
  const account = await CustomerAccount.findOne({ email: parsed.data.email }).select("+passwordHash");
  if (account && account.active === false) {
    return response.status(403).json({ error: { code: "ACCOUNT_DISABLED", message: "This account is currently disabled. Please contact Wish support." } });
  }
  const passwordMatches = account ? await bcrypt.compare(parsed.data.password, account.passwordHash) : false;
  if (!account || !passwordMatches) {
    return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
  }
  const accessToken = jwt.sign(
    { role: "customer" },
    env.JWT_ACCESS_SECRET,
    { subject: String(account._id), expiresIn: "7d", algorithm: "HS256" },
  );
  return response.json({
    accessToken,
    tokenType: "Bearer",
    expiresIn: "7d",
    customer: { id: String(account._id), name: account.name, email: account.email, phone: account.phone },
  });
});

router.get("/me", requireCustomerUser, async (request, response) => {
  return response.json({ customer: request.customer });
});

router.get("/me/plans", requireCustomerUser, async (request, response) => {
  const plans = await PlanRequest.find({ accountId: request.customer.id })
    .select("planToken status eventLocation weddingDate guests budget items estimatedTotal progressUpdates createdAt updatedAt")
    .sort({ createdAt: -1 })
    .lean();
  return response.json({ plans });
});

router.post("/me/plans/link", requireCustomerUser, async (request, response) => {
  const token = z.string().trim().toUpperCase().regex(/^WISH-[A-F0-9]{16}$/).safeParse(request.body?.planToken);
  if (!token.success) {
    return response.status(400).json({ error: { code: "INVALID_PLAN_TOKEN", message: "Enter a valid plan token." } });
  }
  const plan = await PlanRequest.findOne({ planToken: token.data, "customer.email": request.customer.email });
  if (!plan) {
    return response.status(404).json({ error: { code: "PLAN_NOT_FOUND", message: "We could not find a plan with this token and your account email." } });
  }
  if (plan.accountId && String(plan.accountId) !== request.customer.id) {
    return response.status(409).json({ error: { code: "PLAN_ALREADY_LINKED", message: "This plan is already linked to another account." } });
  }
  plan.accountId = request.customer.id;
  await plan.save();
  return response.json({ planToken: plan.planToken });
});

router.post("/", planRequestRateLimit, async (request, response) => {
  const parsed = registerSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_ACCOUNT", message: "Check your account details and try again." } });
  }
  const existing = await CustomerAccount.exists({ email: parsed.data.email });
  if (existing) {
    return response.status(409).json({ error: { code: "ACCOUNT_EXISTS", message: "An account already exists for this email address." } });
  }

  let linkedRequest = null;
  if (parsed.data.planToken) {
    linkedRequest = await PlanRequest.findOne({ planToken: parsed.data.planToken, "customer.email": parsed.data.email });
    if (!linkedRequest) {
      return response.status(400).json({ error: { code: "PLAN_EMAIL_MISMATCH", message: "Use the email address from your submitted plan." } });
    }
    if (linkedRequest.accountId) {
      return response.status(409).json({ error: { code: "PLAN_ALREADY_LINKED", message: "This plan is already linked to an account." } });
    }
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const account = await CustomerAccount.create({
    name: parsed.data.name,
    email: parsed.data.email,
    phone: parsed.data.phone,
    passwordHash,
  });
  if (linkedRequest) {
    linkedRequest.accountId = account._id;
    await linkedRequest.save();
  }

  return response.status(201).json({
    account: { id: String(account._id), name: account.name, email: account.email },
    linkedPlanToken: linkedRequest?.planToken ?? null,
  });
});

export default router;
