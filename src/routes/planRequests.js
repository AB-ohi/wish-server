import { randomBytes } from "node:crypto";
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { PlanRequest } from "../models/PlanRequest.js";
import { PlanEmailVerification } from "../models/PlanEmailVerification.js";
import { planRequestRateLimit } from "../middleware/rateLimits.js";
import { requireTeamUser } from "../middleware/requireAdmin.js";

const router = Router();
const itemSchema = z.object({
  itemId: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(160),
  estimatedPrice: z.number().int().min(0).max(100000000),
  pricePeriod: z.enum(["once", "day", "perGuest"]).default("once"),
});

function todayInBusinessZone() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: env.BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

const submitSchema = z.object({
  emailVerificationId: z.string().regex(/^[a-f0-9]{48}$/),
  customer: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().regex(/^[+0-9 ()-]{7,30}$/, "Enter a valid phone number."),
    email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  }),
  eventLocation: z.string().trim().min(2).max(120),
  weddingDate: z.iso.date().refine((value) => value >= todayInBusinessZone(), "Choose today or a future date."),
  guests: z.number().int().min(1).max(10000),
  budget: z.number().int().min(0).max(1000000000),
  items: z.array(itemSchema).min(1).max(100),
  notes: z.string().trim().max(2000).optional().default(""),
}).superRefine((value, context) => {
  const ids = value.items.map((item) => item.itemId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "A plan item cannot be submitted more than once." });
  }
});

const statusSchema = z.object({
  status: z.enum(["new", "contacted", "quoted", "start", "booked", "completed", "closed"]),
});
const progressSchema = z.object({
  itemId: z.string().trim().min(1).max(100),
  percent: z.number().int().min(0).max(100),
  note: z.string().trim().min(3).max(500),
});

function makePlanToken() {
  return `WISH-${randomBytes(8).toString("hex").toUpperCase()}`;
}

router.post("/", planRequestRateLimit, async (request, response) => {
  const parsed = submitSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({
      error: {
        code: "INVALID_PLAN_REQUEST",
        message: "Check the required fields and try again.",
        fields: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
      },
    });
  }

  const verification = await PlanEmailVerification.findOneAndUpdate(
    {
      email: parsed.data.customer.email,
      challengeId: parsed.data.emailVerificationId,
      verifiedAt: { $ne: null },
      consumedAt: null,
      expiresAt: { $gt: new Date() },
    },
    { $set: { consumedAt: new Date() } },
    { new: true },
  );
  if (!verification) {
    return response.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Verify the plan email before submitting." } });
  }

  const { emailVerificationId, ...planData } = parsed.data;
  const estimatedTotal = planData.items.reduce((sum, item) => sum + item.estimatedPrice, 0);
  let saved;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      saved = await PlanRequest.create({ ...planData, estimatedTotal, planToken: makePlanToken(), customer: { ...planData.customer, emailVerified: true } });
      break;
    } catch (error) {
      if (error?.code !== 11000 || attempt === 2) throw error;
    }
  }

  return response.status(201).json({
    request: {
      id: String(saved._id),
      planToken: saved.planToken,
      status: saved.status,
      estimatedTotal: saved.estimatedTotal,
      createdAt: saved.createdAt,
    },
  });
});

router.get("/token/:token", async (request, response) => {
  const planToken = String(request.params.token).trim().toUpperCase();
  if (!/^WISH-[A-F0-9]{16}$/.test(planToken)) {
    return response.status(404).json({ error: { code: "PLAN_NOT_FOUND", message: "No plan was found for that token." } });
  }
  const planRequest = await PlanRequest.findOne({ planToken }).select("planToken status eventLocation weddingDate guests budget items estimatedTotal createdAt updatedAt").lean();
  if (!planRequest) {
    return response.status(404).json({ error: { code: "PLAN_NOT_FOUND", message: "No plan was found for that token." } });
  }
  return response.json({ request: planRequest });
});

router.get("/", requireTeamUser, async (request, response) => {
  const statusValue = request.query.status;
  const allowedStatuses = ["new", "contacted", "quoted", "start", "booked", "completed", "closed"];
  if (statusValue && !allowedStatuses.includes(String(statusValue))) {
    return response.status(400).json({ error: { code: "INVALID_STATUS", message: "Unknown request status." } });
  }
  const limit = Math.min(Math.max(Number.parseInt(String(request.query.limit ?? "25"), 10) || 25, 1), 100);
  const page = Math.max(Number.parseInt(String(request.query.page ?? "1"), 10) || 1, 1);
  const filter = statusValue ? { status: String(statusValue) } : {};
  const [requests, total] = await Promise.all([
    PlanRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    PlanRequest.countDocuments(filter),
  ]);
  return response.json({ requests, page, limit, total, pages: Math.ceil(total / limit) });
});

router.get("/:id", requireTeamUser, async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  const planRequest = await PlanRequest.findById(request.params.id).lean();
  if (!planRequest) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  return response.json({ request: planRequest });
});

router.patch("/:id/status", requireTeamUser, async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  const parsed = statusSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_STATUS", message: "Choose a valid request status." } });
  }
  const planRequest = await PlanRequest.findById(request.params.id);
  if (!planRequest) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  if (["closed", "completed"].includes(planRequest.status)) {
    return response.status(409).json({ error: { code: "PLAN_TERMINAL", message: "Closed or completed plans cannot be changed. Contact the IT department if this plan needs to be reopened." } });
  }
  if (request.admin.role === "staff" && !(planRequest.status === "quoted" && parsed.data.status === "start")) {
    return response.status(403).json({ error: { code: "STATUS_CHANGE_FORBIDDEN", message: "Staff can only start a plan after it has been quoted." } });
  }
  planRequest.status = parsed.data.status;
  await planRequest.save();
  return response.json({ request: planRequest.toObject() });
});

router.post("/:id/progress", requireTeamUser, async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  const parsed = progressSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_PROGRESS", message: "Choose a plan service, progress from 0 to 100, and add a short update." } });
  }
  const planRequest = await PlanRequest.findById(request.params.id);
  if (!planRequest) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  if (planRequest.status !== "start") {
    return response.status(409).json({ error: { code: "PLAN_NOT_READY", message: "Work progress can only be updated after the plan is started." } });
  }
  const item = planRequest.items.find((entry) => entry.itemId === parsed.data.itemId);
  if (!item) {
    return response.status(400).json({ error: { code: "PLAN_ITEM_NOT_FOUND", message: "Choose a service from this plan." } });
  }
  planRequest.progressUpdates.push({
    ...parsed.data,
    itemName: item.name,
    updatedBy: { id: request.admin.id, email: request.admin.email, role: request.admin.role },
    updatedAt: new Date(),
  });
  await planRequest.save();
  return response.json({ request: planRequest.toObject() });
});

export default router;
