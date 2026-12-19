#!/usr/bin/env node
/**
 * Applies ./d1/schema.sql and imports all ./d1/seed/*.sql chunks into Cloudflare D1.
 * Usage:
 *   node scripts/import-d1.mjs --local
 *   node scripts/import-d1.mjs --remote [--start=001]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DB_NAME = process.env.D1_DB_NAME || 'playcounters-db';

const args = process.argv.slice(2);
const mode = args.includes('--remote') ? '--remote' : '--local';
const startArg = args.find((a) => a.startsWith('--start='));
const startAt = startArg ? startArg.split('=')[1] : null;
const skipSchema = args.includes('--skip-schema');

const seedDir = path.join(ROOT, 'd1', 'seed');
if (!fs.existsSync(seedDir)) {
  console.error('Seed files not found. Run `npm run db:export-sql` first.');
  process.exit(1);
}

const wrangler = path.join(ROOT, 'node_modules', '.bin', 'wrangler');

function runFile(filePath, label) {
  const cmdArgs = ['d1', 'execute', DB_NAME, mode, '--yes', '--file', filePath];
  process.stdout.write(`[${mode}] ${label} ... `);
  const t0 = Date.now();
  execFileSync(wrangler, cmdArgs, { cwd: ROOT, stdio: 'pipe' });
  console.log(`ok (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

if (!skipSchema) {
  runFile(path.join(ROOT, 'd1', 'schema.sql'), 'schema.sql');
}

const files = fs.readdirSync(seedDir).filter((f) => f.endsWith('.sql')).sort();
for (const f of files) {
  if (startAt && f < startAt) continue;
  runFile(path.join(seedDir, f), `seed/${f}`);
}

console.log(`\nDone importing ${files.length} seed chunks into ${DB_NAME} (${mode}).`);
