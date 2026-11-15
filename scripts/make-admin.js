/**
 * Create an admin account, or turn an existing account into an admin and set its password.
 *
 *   node scripts/make-admin.js you@example.com "your-new-password"
 *
 * Admins are always approved and are not locked to a single device.
 */
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");

async function main() {
  const [email, password] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Usage: node scripts/make-admin.js <email> "<password>"');
    process.exit(1);
  }
  if (password.length < 6) {
    console.error("Password must be at least 6 characters.");
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const normalized = email.toLowerCase().trim();
    const passwordHash = await bcrypt.hash(password, 12);
    const data = {
      passwordHash,
      role: "ADMIN",
      status: "APPROVED",
      approvedAt: new Date(),
      activeSessionId: null, // sign out any existing session
    };
    const existing = await prisma.user.findUnique({ where: { email: normalized } });
    if (existing) {
      await prisma.user.update({ where: { id: existing.id }, data });
      console.log(`[+] ${normalized} is now an admin (password updated).`);
    } else {
      await prisma.user.create({ data: { email: normalized, name: "Admin", ...data } });
      console.log(`[+] Created admin account ${normalized}.`);
    }
    console.log("    Sign in at /login, then open /admin to approve requests.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
