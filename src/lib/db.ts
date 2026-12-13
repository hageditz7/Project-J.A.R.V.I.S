import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

// Prisma reads PROJECT_JAVRIS_POSTGRES_PRISMA_URL from the schema datasource.
// This is the Supabase transaction-pooler URL supplied by the Vercel integration.
// Keep query logging out of production to avoid noisy logs and unnecessary overhead.
export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

// Reuse the client during local hot reloads. Vercel production functions also
// reuse this module-level instance for warm invocations.
if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
