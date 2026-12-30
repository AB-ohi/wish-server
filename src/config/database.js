import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase() {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI, {
    dbName: "wish",
    autoIndex: env.NODE_ENV !== "production",
    serverSelectionTimeoutMS: 10000,
  });
  console.info("MongoDB connected");
}

export async function closeDatabase() {
  await mongoose.disconnect();
}
