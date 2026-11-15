/**
 * Copy all data from the local SQLite database (prisma/dev.db) into the database
 * configured in .env (e.g. Supabase PostgreSQL). Run after switching the schema:
 *
 *   node scripts/switch-db.js postgresql
 *   npx prisma db push && npx prisma generate
 *   node scripts/copy-sqlite-to-postgres.js [path/to/dev.db]
 *
 * Rows that already exist in the target (same id) are skipped, so it is safe to re-run.
 * Media files stay in public/uploads and public/exports; only database rows are copied.
 */
const fs = require('fs');
const path = require('path');

// Load .env (KEY=value lines) without extra dependencies; real env vars win
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const { DatabaseSync } = require('node:sqlite');
const { PrismaClient, Prisma } = require('@prisma/client');

// Parents before children so foreign keys are satisfied
const MODELS = ['User', 'Project', 'CaptionSegment', 'AudioTrack', 'Job'];
const BATCH = 500;

async function main() {
  const sourcePath = path.resolve(process.argv[2] || path.join(__dirname, '..', 'prisma', 'dev.db'));
  const targetUrl = process.env.DATABASE_URL || '';
  const targetIsPostgres = /^postgres(ql)?:\/\//.test(targetUrl);
  if (!targetIsPostgres && !process.env.COPY_ALLOW_ANY_TARGET) {
    console.error('DATABASE_URL in .env must point to PostgreSQL (Supabase) before copying.');
    process.exit(1);
  }

  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const prisma = new PrismaClient();
  const models = Object.fromEntries(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));

  try {
    for (const name of MODELS) {
      const model = models[name];
      const scalarFields = model.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum');
      const rows = source.prepare(`SELECT * FROM "${name}"`).all();

      const data = rows.map((row) => {
        const out = {};
        for (const field of scalarFields) {
          let value = row[field.name];
          if (value === undefined) continue; // column not present in the old database
          if (value !== null && field.type === 'DateTime') value = new Date(typeof value === 'number' ? value : String(value));
          if (value !== null && field.type === 'Boolean') value = Boolean(value);
          out[field.name] = value;
        }
        return out;
      });

      const delegate = prisma[name.charAt(0).toLowerCase() + name.slice(1)];
      let inserted = 0;
      for (let i = 0; i < data.length; i += BATCH) {
        const result = await delegate.createMany({
          data: data.slice(i, i + BATCH),
          ...(targetIsPostgres ? { skipDuplicates: true } : {}),
        });
        inserted += result.count;
      }
      console.log(`[+] ${name}: ${inserted} of ${rows.length} rows copied`);
    }
    console.log('Done. Start the app with: npm run dev');
  } finally {
    source.close();
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
