import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(rootDir, '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const isLive = process.argv.includes('--live');
if (!isLive) {
  process.stdout.write(
    'PHASE07_AI_SMOKE_SKIPPED: Pass --live to execute opt-in Groq commentary (3 calls) and Ask intent (3 calls) smoke checks against synthetic fixtures.\n',
  );
  process.exit(0);
}

const apiKey = process.env.GROQ_API_KEY?.trim();
if (!apiKey) {
  process.stderr.write(
    'PHASE07_AI_SMOKE_PENDING: GROQ_API_KEY is not configured in local .env or environment.\n',
  );
  process.exit(2);
}

const commentaryModel = process.env.AI_COMMENTARY_MODEL?.trim() || 'openai/gpt-oss-20b';
const askModel = process.env.AI_ASK_MODEL?.trim() || 'openai/gpt-oss-20b';
const commentaryTimeoutMs = Number(process.env.AI_COMMENTARY_TIMEOUT_MS ?? '5000');
const askTimeoutMs = Number(process.env.AI_ASK_TIMEOUT_MS ?? '5000');

const commentaryPath = path.join(rootDir, 'dist-server', 'server', 'commentary', 'provider.js');
const askPath = path.join(rootDir, 'dist-server', 'server', 'ask', 'groqIntent.js');
if (!existsSync(commentaryPath) || !existsSync(askPath)) {
  process.stderr.write('Compiled Phase 07 adapters missing; run npm run build first.\n');
  process.exit(1);
}

const { createGroqCommentaryProvider } = await import(pathToFileURL(commentaryPath).href);
const { createGroqIntentClassifier } = await import(pathToFileURL(askPath).href);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const commentaryProvider = createGroqCommentaryProvider({
  apiKey,
  model: commentaryModel,
  timeoutMs: Number.isFinite(commentaryTimeoutMs) && commentaryTimeoutMs >= 500 ? commentaryTimeoutMs : 5000,
  maxConcurrency: 1,
  onError: (code) => {
    process.stdout.write(`  [commentary_error] code=${code}\n`);
  },
});

const askClassifier = createGroqIntentClassifier({
  apiKey,
  model: askModel,
  timeoutMs: Number.isFinite(askTimeoutMs) && askTimeoutMs >= 500 ? askTimeoutMs : 5000,
  maxConcurrency: 1,
  onError: (reason) => {
    process.stdout.write(`  [ask_error] reason=${reason}\n`);
  },
});

const syntheticDeliveries = [
  {
    label: 'four',
    facts: { kind: '4', batRuns: 4, extras: 0, isLegal: true, isWicket: false, freeHit: false },
  },
  {
    label: 'wide',
    facts: { kind: 'wide', batRuns: 0, extras: 1, isLegal: false, isWicket: false, freeHit: false },
  },
  {
    label: 'bowled',
    facts: { kind: 'bowled', batRuns: 0, extras: 0, isLegal: true, isWicket: true, freeHit: false },
  },
];

const syntheticQuestions = [
  { label: 'score', question: 'What is the current score?', expectedIntent: 'score' },
  { label: 'batter_runs', question: 'How many runs has Aarav Rao scored?', expectedIntent: 'batter_runs' },
  { label: 'unsupported_weather', question: 'Will it rain tomorrow in Mumbai?', expectedIntent: 'unsupported' },
];

process.stdout.write(
  `PHASE07_AI_SMOKE_START plannedCalls=6 (commentary=3, ask=3) commentaryModel=${commentaryModel} askModel=${askModel}\n`,
);

let commentaryPassed = 0;
let commentaryFailed = 0;
for (let i = 0; i < syntheticDeliveries.length; i += 1) {
  const sample = syntheticDeliveries[i];
  const res = await commentaryProvider.generateLine(sample.facts);
  if (res.ok) {
    commentaryPassed += 1;
    process.stdout.write(
      `PASS commentary[${sample.label}] provider=${res.provider} model=${res.model} provenance=fresh line="${res.line}"\n`,
    );
  } else {
    commentaryFailed += 1;
    process.stdout.write(`FAIL commentary[${sample.label}] code=${res.code}\n`);
  }
  await sleep(2200);
}

let askPassed = 0;
let askFailed = 0;
for (let i = 0; i < syntheticQuestions.length; i += 1) {
  const sample = syntheticQuestions[i];
  const res = await askClassifier.classify(sample.question);
  if (res.ok && res.intent.intent === sample.expectedIntent) {
    askPassed += 1;
    process.stdout.write(
      `PASS ask[${sample.label}] intent=${res.intent.intent} innings=${String(res.intent.innings)} player=${String(res.intent.playerName)}\n`,
    );
  } else if (res.ok) {
    askFailed += 1;
    process.stdout.write(
      `FAIL ask[${sample.label}] expected=${sample.expectedIntent} received=${res.intent.intent}\n`,
    );
  } else {
    askFailed += 1;
    process.stdout.write(`FAIL ask[${sample.label}] reason=${res.reason}\n`);
  }
  if (i < syntheticQuestions.length - 1) {
    await sleep(2200);
  }
}

process.stdout.write(
  `PHASE07_AI_SMOKE_SUMMARY commentary=${commentaryPassed}/${syntheticDeliveries.length} ask=${askPassed}/${syntheticQuestions.length} totalFailed=${commentaryFailed + askFailed}\n`,
);
assert.equal(commentaryFailed + askFailed, 0, 'One or more Phase 07 live AI smoke checks failed.');
