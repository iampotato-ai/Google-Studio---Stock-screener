#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { execSync, spawnSync } from 'child_process';

const root = process.cwd();
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const npxCmd = isWin ? 'npx.cmd' : 'npx';

function logStep(msg) {
  console.log(`\n[setup:local] ${msg}`);
}

function fail(msg) {
  console.error(`\n[setup:local] ERROR: ${msg}`);
  process.exit(1);
}

function runCommand(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: root,
    stdio: opts.silent ? 'pipe' : 'inherit',
    shell: isWin && (cmd.endsWith('.cmd') || cmd.endsWith('.bat')),
    encoding: 'utf8',
  });
  return res;
}

// 1. Verify Node.js >= 20
const major = Number(process.versions.node.split('.')[0] || 0);
if (major < 20) {
  fail(`Node.js 20+ is required (detected v${process.versions.node}).`);
}

// 2. Ensure .env exists (copy .env.example if missing)
const envPath = path.join(root, '.env');
const envExamplePath = path.join(root, '.env.example');
if (!fs.existsSync(envPath)) {
  if (!fs.existsSync(envExamplePath)) {
    fail('.env.example not found in project root.');
  }
  fs.copyFileSync(envExamplePath, envPath);
  logStep('Created .env from .env.example (configured for local Docker PostgreSQL).');
} else {
  logStep('Found existing .env (keeping your existing values).');
}

// 3. Check Docker Desktop is installed & running
logStep('Checking Docker Desktop status...');
const dockerCheck = runCommand('docker', ['info'], { silent: true });
if (dockerCheck.status !== 0) {
  fail(
    'Docker Desktop is not running or not installed. Start Docker Desktop on Windows and wait until the engine shows "Running", then re-run `npm run setup:local`.'
  );
}

// 4. Start PostgreSQL via Docker Compose
logStep('Starting local PostgreSQL container (docker compose up -d)...');
const upRes = runCommand('docker', ['compose', 'up', '-d']);
if (upRes.status !== 0) {
  fail('Failed to start PostgreSQL container with `docker compose up -d`.');
}

// 5. Wait for PostgreSQL readiness
logStep('Waiting for PostgreSQL to accept connections on localhost:5432...');
let pgReady = false;
for (let attempt = 1; attempt <= 25; attempt++) {
  try {
    execSync('docker compose exec -T postgres pg_isready -U momentum -d momentumscan', {
      cwd: root,
      stdio: 'ignore',
    });
    pgReady = true;
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}
if (!pgReady) {
  fail('PostgreSQL container did not become ready in time. Check `docker compose logs postgres`.');
}
console.log('[setup:local] PostgreSQL is ready.');

// 6. Generate Prisma Client & Push Schema
logStep('Generating Prisma client...');
if (runCommand(npxCmd, ['prisma', 'generate']).status !== 0) {
  fail('`npx prisma generate` failed.');
}

logStep('Pushing Prisma schema to local PostgreSQL...');
if (runCommand(npxCmd, ['prisma', 'db', 'push']).status !== 0) {
  fail('`npx prisma db push` failed. Verify DATABASE_URL in .env matches docker-compose.yml.');
}

// 7. Build client auth bundle & server check
logStep('Building client auth bundle and server bundle...');
if (runCommand(npmCmd, ['run', 'build']).status !== 0) {
  fail('`npm run build` failed.');
}

console.log('\n============================================================');
console.log('MomentumScan local setup complete!');
console.log('Next steps in Antigravity terminal:');
console.log('  1. Run:   npm run dev');
console.log('  2. Open:  http://localhost:3000');
console.log('============================================================\n');
