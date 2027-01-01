import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { CustomerAccount } from "../models/CustomerAccount.js";
import { requireAdmin } from "../middleware/requireAdmin.js";

const router = Router();
const updateSchema = z.object({ active: z.boolean() });

router.use(requireAdmin);

router.get("/", async (_request, response) => {
  const customers = await CustomerAccount.find()
    .select("name email phone active createdAt")
    .sort({ createdAt: -1 })
    .limit(5000)
    .lean();
  return response.json({ customers: customers.map((customer) => ({ ...customer, active: customer.active !== false })) });
});

router.patch("/:id", async (request, response) => {
  if (!mongoose.isValidObjectId(request.params.id)) {
    return response.status(404).json({ error: { code: "CUSTOMER_NOT_FOUND", message: "Customer account not found." } });
  }
  const parsed = updateSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: { code: "INVALID_CUSTOMER_UPDATE", message: "Choose a valid customer account state." } });
  }
  const customer = await CustomerAccount.findByIdAndUpdate(request.params.id, parsed.data, { new: true, runValidators: true })
    .select("name email phone active createdAt")
    .lean();
  if (!customer) return response.status(404).json({ error: { code: "CUSTOMER_NOT_FOUND", message: "Customer account not found." } });
  return response.json({ customer });
});

export default router;
