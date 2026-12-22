import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputZipPath = path.join(rootDir, 'Krikbuzz-Live-Phase10.1.zip');
const screenshotsZipPath = path.join(rootDir, 'Krikbuzz-Live-Phase10-Screenshots.zip');

// Explicit allowlist of reviewed Phase 01–10 files.
const ALLOWLIST = [
  '.env.example',
  '.gitattributes',
  '.github/workflows/ci.yml',
  '.gitignore',
  'PROGRESS.md',
  'PROJECT_CONTEXT.md',
  'README.md',
  'client/index.html',
  'client/public/icons/apple-touch-icon.png',
  'client/public/icons/icon-192.png',
  'client/public/icons/icon-512.png',
  'client/public/icons/maskable-512.png',
  'client/public/manifest.webmanifest',
  'client/src/App.module.css',
  'client/src/App.tsx',
  'client/src/components/ui/Avatar.tsx',
  'client/src/components/ui/Button.tsx',
  'client/src/components/ui/EmptyState.tsx',
  'client/src/components/ui/Icon.tsx',
  'client/src/components/ui/Skeleton.tsx',
  'client/src/components/ui/StatusBadge.tsx',
  'client/src/components/ui/Ui.module.css',
  'client/src/features/ask/AskPanel.module.css',
  'client/src/features/ask/AskPanel.tsx',
  'client/src/features/ask/askClient.ts',
  'client/src/features/ask/useAsk.ts',
  'client/src/features/auth/AuthContext.tsx',
  'client/src/features/auth/authContextValue.ts',
  'client/src/features/auth/AuthPanel.module.css',
  'client/src/features/auth/AuthPanel.tsx',
  'client/src/features/auth/authClient.ts',
  'client/src/features/chat/ChatPanel.module.css',
  'client/src/features/chat/ChatPanel.tsx',
  'client/src/features/chat/chatClient.ts',
  'client/src/features/chat/chatStore.ts',
  'client/src/features/chat/useChat.ts',
  'client/src/features/commentary/commentaryStore.ts',
  'client/src/features/commentary/useCommentary.ts',
  'client/src/features/match/MatchCentre.module.css',
  'client/src/features/match/MatchCentre.tsx',
  'client/src/features/match/TeamEmblem.tsx',
  'client/src/features/match/matchStore.ts',
  'client/src/features/match/matchViewHelpers.ts',
  'client/src/features/match/teamIdentity.ts',
  'client/src/features/match/useMatchFeed.ts',
  'client/src/features/offline/OfflineBanner.module.css',
  'client/src/features/offline/OfflineBanner.tsx',
  'client/src/features/offline/offlineTypes.ts',
  'client/src/features/offline/scorecardStorage.ts',
  'client/src/features/predictions/LeaderboardPanel.tsx',
  'client/src/features/predictions/Predictions.module.css',
  'client/src/features/predictions/PredictionsPanel.tsx',
  'client/src/features/predictions/predictionsClient.ts',
  'client/src/features/predictions/usePredictions.ts',
  'client/src/features/pwa/InstallAppButton.tsx',
  'client/src/features/pwa/Pwa.module.css',
  'client/src/features/pwa/UpdateAvailable.tsx',
  'client/src/features/pwa/registerPwa.ts',
  'client/src/features/pwa/useInstallPrompt.ts',
  'client/src/healthClient.ts',
  'client/src/main.tsx',
  'client/src/styles/globals.css',
  'client/src/styles/motion.css',
  'client/src/styles/tokens.css',
  'compose.yaml',
  'docs/DEPLOYMENT.md',
  'docs/PHASE_01.md',
  'docs/PHASE_02.md',
  'docs/PHASE_03.md',
  'docs/PHASE_04.md',
  'docs/PHASE_05.md',
  'docs/PHASE_06.md',
  'docs/PHASE_07.md',
  'docs/PHASE_09.md',
  'docs/PHASE_10.md',
  'docs/evidence/phase-01.md',
  'docs/evidence/phase-02.md',
  'docs/evidence/phase-03.md',
  'docs/evidence/phase-04.md',
  'docs/evidence/phase-05.md',
  'docs/evidence/phase-06.md',
  'docs/evidence/phase-07.md',
  'docs/evidence/phase-08.md',
  'docs/evidence/phase-09.md',
  'docs/evidence/phase-10.md',
  'docs/walkthrough.md',
  'eslint.config.js',
  'migrations/001_foundation.sql',
  'migrations/002_sessions.sql',
  'migrations/003_match_engine.sql',
  'migrations/004_predictions.sql',
  'migrations/005_chat.sql',
  'migrations/006_commentary.sql',
  'package-lock.json',
  'package.json',
  'railway.json',
  'scripts/dev.mjs',
  'scripts/moderation-seven.mjs',
  'scripts/moderation-smoke.mjs',
  'scripts/phase07-ai-smoke.mjs',
  'scripts/phase09-pwa-smoke.mjs',
  'scripts/phase10-ui-smoke.mjs',
  'scripts/review-zip.mjs',
  'scripts/smoke.mjs',
  'scripts/start.mjs',
  'scripts/ws-load-probe.mjs',
  'server/ai/deterministicFilter.ts',
  'server/ai/groqModeration.ts',
  'server/ai/moderationService.ts',
  'server/ai/types.ts',
  'server/app.ts',
  'server/ask/groqIntent.ts',
  'server/ask/intents.ts',
  'server/ask/routes.ts',
  'server/ask/service.ts',
  'server/auth/guards.ts',
  'server/auth/password.ts',
  'server/auth/rateLimit.ts',
  'server/auth/routes.ts',
  'server/auth/service.ts',
  'server/auth/session.ts',
  'server/chat/limiter.ts',
  'server/chat/routes.ts',
  'server/chat/service.ts',
  'server/commentary/provider.ts',
  'server/commentary/routes.ts',
  'server/commentary/validator.ts',
  'server/commentary/worker.ts',
  'server/config.ts',
  'server/cricket/engine.ts',
  'server/cricket/rng.ts',
  'server/cricket/teams.ts',
  'server/db/migrate.ts',
  'server/db/pool.ts',
  'server/main.ts',
  'server/matches/errors.ts',
  'server/matches/routes.ts',
  'server/matches/scheduler.ts',
  'server/matches/service.ts',
  'server/predictions/routes.ts',
  'server/predictions/rules.ts',
  'server/predictions/service.ts',
  'server/realtime/hub.ts',
  'server/realtime/protocol.ts',
  'shared/contracts.ts',
  'shared/cricket.ts',
  'tests/contract/authValidation.test.ts',
  'tests/contract/health.test.ts',
  'tests/contract/healthClient.test.ts',
  'tests/integration/auth.test.ts',
  'tests/integration/chat.test.ts',
  'tests/integration/commentaryAndAsk.test.ts',
  'tests/integration/db.test.ts',
  'tests/integration/matches.test.ts',
  'tests/integration/predictions.test.ts',
  'tests/integration/realtime.test.ts',
  'tests/integration/startupRecovery.test.ts',
  'tests/unit/chatAndModeration.test.ts',
  'tests/unit/commentaryAndAsk.test.ts',
  'tests/unit/cricket.test.ts',
  'tests/unit/offlineScorecard.test.ts',
  'tests/unit/predictionsAndStore.test.ts',
  'tests/unit/pwa.test.ts',
  'tests/unit/realtimeAndStore.test.ts',
  'tests/unit/uiPhase10.test.ts',
  'tsconfig.json',
  'tsconfig.server.json',
  'tsconfig.tests.json',
  'vite.config.ts',
  'vitest.config.ts',
  'vitest.integration.config.ts',
].sort();

const FORBIDDEN_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-server',
  'coverage',
  'pgdata',
  'logs',
  '.vscode',
  '.idea',
]);

const FORBIDDEN_EXTENSIONS = ['.zip', '.log', '.dump', '.bak', '.tsbuildinfo', '.pem', '.key'];

const SECRET_PATTERNS = [
  { name: 'private_key_block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'api_key_prefix', re: /\b(?:sk-|gsk_)[A-Za-z0-9_-]{20,}/ },
  { name: 'aws_access_key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'github_token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'vite_secret_var', re: /\bVITE_[A-Z0-9_]*(?:DB|DATABASE|POSTGRES|PASSWORD|SECRET|TOKEN|KEY)\b/ },
  { name: 'hex_postgres_password', re: /postgres(?:ql)?:\/\/[^:\s]+:[0-9a-f]{32,}@/i },
];

const ENV_EXAMPLE_PLACEHOLDER_PATTERNS = [
  /^POSTGRES_PASSWORD=(.+)$/m,
  /^DATABASE_URL=(.+)$/m,
  /^TEST_DATABASE_URL=(.+)$/m,
];

function assertSafeAllowlistedPath(relPath) {
  if (relPath.startsWith('/') || relPath.includes('..') || relPath.includes('\\')) {
    throw new Error(`Unsafe archive path rejected: ${relPath}`);
  }
  const parts = relPath.split('/');
  const base = parts[parts.length - 1] ?? '';

  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
    throw new Error(`Private environment file rejected: ${relPath}`);
  }
  for (const segment of parts) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      throw new Error(`Forbidden directory segment rejected: ${relPath}`);
    }
  }
  for (const ext of FORBIDDEN_EXTENSIONS) {
    if (relPath.toLowerCase().endsWith(ext)) {
      throw new Error(`Forbidden file extension rejected: ${relPath}`);
    }
  }
}

function collectLocalSecretsForLeakCheck() {
  const secrets = new Set();
  const envPath = path.join(rootDir, '.env');
  if (!existsSync(envPath)) {
    return [];
  }
  const text = readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();
    if (!val) continue;
    if (/PASSWORD|SECRET|TOKEN|API_KEY/i.test(key) && val.length >= 8) {
      secrets.add(val);
    }
    if (/DATABASE_URL/i.test(key)) {
      try {
        const parsed = new URL(val);
        if (parsed.password && parsed.password.length >= 8) {
          secrets.add(decodeURIComponent(parsed.password));
          secrets.add(parsed.password);
        }
      } catch {
        // Ignore unparseable local URL during leak scan.
      }
    }
  }
  return Array.from(secrets);
}

function validateEnvExample(content) {
  for (const pattern of ENV_EXAMPLE_PLACEHOLDER_PATTERNS) {
    const match = pattern.exec(content);
    if (!match || !match[1]) {
      throw new Error('Expected placeholder entry missing in .env.example');
    }
    if (!match[1].includes('replace_with_')) {
      throw new Error('.env.example must contain safe placeholder values only');
    }
  }
  const groqLine = /^GROQ_API_KEY=(.*)$/m.exec(content);
  if (!groqLine) {
    throw new Error('Expected GROQ_API_KEY empty placeholder in .env.example');
  }
  const groqVal = (groqLine[1] ?? '').trim();
  if (groqVal.length > 0 && !groqVal.includes('replace_with_')) {
    throw new Error('GROQ_API_KEY in .env.example must be empty or a safe placeholder');
  }
}

function scanFiles(files) {
  const localSecrets = collectLocalSecretsForLeakCheck();
  for (const relPath of files) {
    assertSafeAllowlistedPath(relPath);
    const fullPath = path.join(rootDir, relPath);
    if (!existsSync(fullPath)) {
      throw new Error(`Allowlisted file missing: ${relPath}`);
    }
    if (relPath.toLowerCase().endsWith('.png')) {
      continue;
    }
    const content = readFileSync(fullPath, 'utf8');
    if (relPath === '.env.example') {
      validateEnvExample(content);
    }
    for (const secret of localSecrets) {
      if (content.includes(secret)) {
        throw new Error(`Secret leak detected in ${relPath} (value redacted)`);
      }
    }
    if (relPath === 'package-lock.json') {
      continue;
    }
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.re.test(content)) {
        throw new Error(`Security scan failed for ${relPath}: matched ${pattern.name}`);
      }
    }
  }
}

function createAndVerifyZipWindows(files, targetZipPath) {
  const listLiteral = files.map((f) => `'${f.replace(/'/g, "''")}'`).join(',');
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = '${rootDir.replace(/'/g, "''")}'
$zipPath = '${targetZipPath.replace(/'/g, "''")}'
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  $list = @(${listLiteral})
  foreach ($rel in $list) {
    $src = Join-Path $root ($rel -replace '/', '\\')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $src, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $zip.Dispose()
}
$verify = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $verify.Entries | Sort-Object FullName | ForEach-Object { '{0}|{1}' -f $_.FullName, $_.Length }
} finally {
  $verify.Dispose()
}
`;
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
    encoding: 'utf8',
  });
}

function createAndVerifyZipPosix(files, targetZipPath) {
  const pyScript = `
import json, os, sys, zipfile
root, out_path = sys.argv[1], sys.argv[2]
files = json.loads(sys.argv[3])
if os.path.exists(out_path):
    os.remove(out_path)
with zipfile.ZipFile(out_path, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for rel in files:
        zf.write(os.path.join(root, rel), arcname=rel)
with zipfile.ZipFile(out_path, 'r') as zf:
    for info in sorted(zf.infolist(), key=lambda i: i.filename):
        print(f"{info.filename}|{info.file_size}")
`;
  return execFileSync('python3', ['-c', pyScript, rootDir, targetZipPath, JSON.stringify(files)], {
    encoding: 'utf8',
  });
}

function verifyArchiveListing(listingText, expectedFiles) {
  const lines = listingText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const actualEntries = [];
  for (const line of lines) {
    const sep = line.indexOf('|');
    if (sep <= 0) {
      throw new Error(`Malformed archive listing line: ${line}`);
    }
    const entryName = line.slice(0, sep);
    const sizeText = line.slice(sep + 1);
    assertSafeAllowlistedPath(entryName);
    actualEntries.push({ entryName, size: Number(sizeText) });
  }

  const actualNames = actualEntries.map((e) => e.entryName).sort();
  if (actualNames.length !== expectedFiles.length) {
    throw new Error(`Archive entry count mismatch: expected=${expectedFiles.length} actual=${actualNames.length}`);
  }
  for (let i = 0; i < expectedFiles.length; i += 1) {
    if (actualNames[i] !== expectedFiles[i]) {
      throw new Error(`Archive mismatch at index ${i}: expected=${expectedFiles[i]} actual=${actualNames[i]}`);
    }
  }
  return actualEntries;
}

const SCREENSHOT_ALLOWLIST = [
  'test-results/phase10/before-desktop.png',
  'test-results/phase10/before-mobile.png',
  'test-results/phase10/before-auth.png',
  'test-results/phase10/after-desktop-live.png',
  'test-results/phase10/after-mobile-live.png',
  'test-results/phase10/after-over-and-commentary.png',
  'test-results/phase10/after-ask.png',
  'test-results/phase10/after-predictions.png',
  'test-results/phase10/after-leaderboard.png',
  'test-results/phase10/after-chat.png',
  'test-results/phase10/after-login.png',
  'test-results/phase10/after-register.png',
  'test-results/phase10/after-offline.png',
  'test-results/phase10/after-reconnecting.png',
].sort();

scanFiles(ALLOWLIST);
const listing =
  process.platform === 'win32'
    ? createAndVerifyZipWindows(ALLOWLIST, outputZipPath)
    : createAndVerifyZipPosix(ALLOWLIST, outputZipPath);
const verifiedEntries = verifyArchiveListing(listing, ALLOWLIST);
const archiveBytes = statSync(outputZipPath).size;

process.stdout.write(`REVIEW_ZIP_OK path=${outputZipPath}\n`);
process.stdout.write(`FILE_COUNT=${verifiedEntries.length} ARCHIVE_BYTES=${archiveBytes}\n`);
process.stdout.write('SECURITY_CHECK=PASS (.env.example placeholders verified, 0 secrets or excluded files)\n');

for (const relShot of SCREENSHOT_ALLOWLIST) {
  if (!existsSync(path.join(rootDir, relShot))) {
    throw new Error(`Screenshot missing for visual evidence archive: ${relShot}`);
  }
}
const shotListing =
  process.platform === 'win32'
    ? createAndVerifyZipWindows(SCREENSHOT_ALLOWLIST, screenshotsZipPath)
    : createAndVerifyZipPosix(SCREENSHOT_ALLOWLIST, screenshotsZipPath);
const verifiedShots = verifyArchiveListing(shotListing, SCREENSHOT_ALLOWLIST);
const shotsBytes = statSync(screenshotsZipPath).size;
process.stdout.write(`SCREENSHOTS_ZIP_OK path=${screenshotsZipPath}\n`);
process.stdout.write(`SCREENSHOT_COUNT=${verifiedShots.length} SCREENSHOTS_BYTES=${shotsBytes}\n`);
