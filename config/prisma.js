const { PrismaClient } = require("@prisma/client");

const globalForPrisma = globalThis;

const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

async function connectPrisma() {
  const url = process.env.DATABASE_URL || "";
  if (!url) {
    console.error(
      "❌ DATABASE_URL is missing. Add your Neon connection string to .env"
    );
    console.error("   Run: npm run db:setup");
    process.exit(1);
  }

  const hostHint = url.replace(/^.*@/, "").replace(/\/.*/, "").split("?")[0];
  console.log(`🔌 Connecting to PostgreSQL host: ${hostHint}`);

  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    console.log("✅ PostgreSQL (Prisma) connected");
  } catch (err) {
    console.error("❌ PostgreSQL connection failed:", err.message);
    if (/Can't reach database|P1001|ENOTFOUND/i.test(err.message)) {
      console.error(
        "💡 Tip: Neon free tier sleeps when idle — retry in a few seconds."
      );
    }
    process.exit(1);
  }
}

module.exports = { prisma, connectPrisma };
