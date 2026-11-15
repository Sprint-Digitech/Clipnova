/**
 * Switch the Prisma datasource between local SQLite and PostgreSQL (e.g. Supabase).
 *
 *   node scripts/switch-db.js postgresql   # uses DATABASE_URL + DIRECT_URL from .env
 *   node scripts/switch-db.js sqlite       # back to DATABASE_URL="file:./dev.db"
 *
 * Afterwards run: npx prisma db push && npx prisma generate
 */
const fs = require('fs');
const path = require('path');

const targetProvider = process.argv[2] || 'sqlite';

if (!['sqlite', 'postgresql'].includes(targetProvider)) {
  console.error("Usage: node scripts/switch-db.js [sqlite|postgresql]");
  process.exit(1);
}

const schemaPath = path.join(__dirname, '..', 'prisma', 'schema.prisma');
let schema = fs.readFileSync(schemaPath, 'utf8');

schema = schema.replace(
  /provider\s*=\s*"(sqlite|postgresql)"/,
  `provider = "${targetProvider}"`
);

// Supabase needs a direct (non-pooled) connection for schema changes
const directUrlLine = /\n\s*directUrl\s*=\s*env\("DIRECT_URL"\)/;
if (targetProvider === 'postgresql') {
  if (!directUrlLine.test(schema)) {
    schema = schema.replace(/(url\s*=\s*env\("DATABASE_URL"\))/, '$1\n  directUrl = env("DIRECT_URL")');
  }
} else {
  schema = schema.replace(directUrlLine, '');
}

fs.writeFileSync(schemaPath, schema, 'utf8');
console.log(`[+] Prisma schema updated to use provider: "${targetProvider}"`);
