import { randomBytes } from "node:crypto";
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { PlanRequest } from "../models/PlanRequest.js";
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
  status: z.enum(["new", "contacted", "quoted", "booked", "closed"]),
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

  const estimatedTotal = parsed.data.items.reduce((sum, item) => sum + item.estimatedPrice, 0);
  let saved;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      saved = await PlanRequest.create({ ...parsed.data, estimatedTotal, planToken: makePlanToken() });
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
  const allowedStatuses = ["new", "contacted", "quoted", "booked", "closed"];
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
  const planRequest = await PlanRequest.findByIdAndUpdate(request.params.id, { status: parsed.data.status }, { new: true, runValidators: true }).lean();
  if (!planRequest) {
    return response.status(404).json({ error: { code: "REQUEST_NOT_FOUND", message: "Plan request not found." } });
  }
  return response.json({ request: planRequest });
});

export default router;