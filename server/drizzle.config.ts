import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "drizzle-kit";

const thisDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(thisDir, "../.env"), override: false });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for drizzle-kit");
}

export default defineConfig({
  // Point to compiled JS so drizzle-kit resolves NodeNext ".js" imports cleanly
  // while schema.ts still imports HIGH_VALUE_THRESHOLD_INR from ../constants.js.
  schema: "./dist/db/schema.js",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
  strict: true,
});
