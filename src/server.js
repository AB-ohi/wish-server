import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDatabase, connectDatabase } from "./config/database.js";

let server;

try {
  await connectDatabase();
  const app = createApp();
  server = app.listen(env.PORT, () => {
    console.info("Wish API listening on port " + env.PORT);
  });
} catch (error) {
  console.error("API startup failed", error?.name ?? "Error");
  process.exit(1);
}

async function shutdown(signal) {
  console.info(signal + " received; shutting down");
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
