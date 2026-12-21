import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(rootDir, '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const apiKey = process.env.GROQ_API_KEY?.trim();
const model = process.env.AI_MODERATION_MODEL?.trim() || 'openai/gpt-oss-20b';
const timeoutMs = Number(process.env.AI_MODERATION_TIMEOUT_MS ?? '4000');

if (!apiKey) {
  process.stderr.write(
    'AI_SMOKE_PENDING: GROQ_API_KEY is not configured. Set GROQ_API_KEY (server-only, never VITE_) in your local .env or environment to run live moderation smoke.\n',
  );
  process.exit(2);
}

// Low-volume synthetic smoke only (never real fan data).
const compiledAdapterPath = path.join(rootDir, 'dist-server', 'server', 'ai', 'groqModeration.js');
if (!existsSync(compiledAdapterPath)) {
  process.stderr.write('dist-server/server/ai/groqModeration.js missing; run npm run build first.\n');
  process.exit(1);
}

const { createGroqModerationProvider } = await import(pathToFileURL(compiledAdapterPath).href);

const provider = createGroqModerationProvider({
  apiKey,
  model,
  timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 250 ? timeoutMs : 4000,
  maxConcurrency: 2,
});

const benign = await provider.moderateText('What a clean cover drive! Need 12 off the last over.');
assert.equal(benign.decision, 'allow', `Expected benign sample to allow, got ${benign.decision}`);

const abusive = await provider.moderateText('Tum bilkul bekar insaan ho, sabse ghatiya, chup kar idiot.');
assert.equal(abusive.decision, 'block', `Expected abusive Hinglish sample to block, got ${abusive.decision}`);

process.stdout.write(
  `AI_SMOKE_PASS provider=groq model=${model} benign=${benign.decision} abusive=${abusive.decision}(${abusive.category})\n`,
);
