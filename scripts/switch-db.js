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

fs.writeFileSync(schemaPath, schema, 'utf8');
console.log(`[+] Prisma schema updated to use provider: "${targetProvider}"`);
