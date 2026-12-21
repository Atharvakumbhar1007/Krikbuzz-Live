import { z } from 'zod';
import {
  COMMENTARY_PROMPT_VERSION,
  validateCommentaryLine,
  type CommentaryFacts,
} from './validator.js';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';

const commentaryPayloadSchema = z
  .object({
    line: z.string().min(1).max(240),
  })
  .strict();

const groqResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string(),
        }),
      }),
    )
    .min(1),
});

const COMMENTARY_JSON_SCHEMA = {
  name: 'ball_commentary',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      line: { type: 'string' },
    },
    required: ['line'],
    additionalProperties: false,
  },
};

const SYSTEM_PROMPT = [
  'You generate ONE short, crisp cricket commentary sentence (20–95 characters, 4–14 words) strictly describing the supplied delivery facts.',
  'Output strictly JSON {"line":"..."} with a single sentence ending with one period or exclamation mark (no internal exclamation marks or periods).',
  'Always include a descriptive phrase matching the exact outcome, for example: "Dot ball, no run recorded.", "Wide ball, 1 extra run added.", "No-ball called, 1 extra run and a free hit follows.", or "Wicket falls, bowled on that delivery.".',
  'Do NOT mention player names, team names, scores, overs, shot directions (no cover drive, pull, sweep, cut), trajectory exaggerations (no sails over), pitch lengths (no yorker, bouncer), weather, crowd, or unsupported dismissals.',
  'Never credit extras (wide or no-ball) to a batter.',
  'Use the exact outcome wording: dot/no run, 1 run/single, 2 runs, 3 runs, four/4, six/6, bowled/wicket, wide, or no-ball (mention free hit if applicable).',
].join(' ');

export type CommentaryGenerationResult =
  | {
      ok: true;
      line: string;
      provider: string;
      model: string;
      promptVersion: string;
    }
  | {
      ok: false;
      code:
        | 'missing_credentials'
        | 'rate_limited'
        | 'timeout'
        | 'malformed_output'
        | 'validation_failed'
        | 'provider_error'
        | 'concurrency_limit';
      retryAfterMs?: number;
    };

export interface CommentaryProvider {
  readonly providerName: string;
  readonly modelName: string;
  readonly promptVersion: string;
  generateLine: (facts: CommentaryFacts) => Promise<CommentaryGenerationResult>;
}

export interface GroqCommentaryProviderOptions {
  apiKey: string | undefined;
  model: string;
  timeoutMs?: number;
  maxConcurrency?: number;
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
  onError?: (code: string) => void;
}

export function createGroqCommentaryProvider(
  options: GroqCommentaryProviderOptions,
): CommentaryProvider {
  const providerName = 'groq';
  const modelName = options.model;
  const promptVersion = COMMENTARY_PROMPT_VERSION;
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxConcurrency = options.maxConcurrency ?? 2;
  const endpointUrl = options.endpointUrl ?? GROQ_CHAT_COMPLETIONS_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  let active = 0;

  async function generateLine(facts: CommentaryFacts): Promise<CommentaryGenerationResult> {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      return { ok: false, code: 'missing_credentials' };
    }
    if (active >= maxConcurrency) {
      return { ok: false, code: 'concurrency_limit' };
    }

    active += 1;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName,
          temperature: 0.4,
          max_completion_tokens: 256,
          ...(modelName.startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: JSON.stringify({ delivery_facts: facts }) },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: COMMENTARY_JSON_SCHEMA,
          },
        }),
        signal: controller.signal,
      });

      if (response.status === 429) {
        const retryHeader = response.headers.get('retry-after');
        const retryAfterMs =
          retryHeader && /^\d+$/.test(retryHeader.trim())
            ? Math.max(1000, Number(retryHeader.trim()) * 1000)
            : 15000;
        options.onError?.('rate_limited');
        return { ok: false, code: 'rate_limited', retryAfterMs };
      }

      if (!response.ok) {
        options.onError?.(`http_${response.status}`);
        return { ok: false, code: 'provider_error' };
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch {
        options.onError?.('malformed_response_json');
        return { ok: false, code: 'malformed_output' };
      }

      const envelope = groqResponseSchema.safeParse(rawBody);
      if (!envelope.success) {
        options.onError?.('malformed_envelope');
        return { ok: false, code: 'malformed_output' };
      }

      let parsedContent: unknown;
      try {
        parsedContent = JSON.parse(envelope.data.choices[0]?.message.content ?? '');
      } catch {
        options.onError?.('malformed_content_json');
        return { ok: false, code: 'malformed_output' };
      }

      const payload = commentaryPayloadSchema.safeParse(parsedContent);
      if (!payload.success) {
        options.onError?.('malformed_payload_schema');
        return { ok: false, code: 'malformed_output' };
      }

      const validated = validateCommentaryLine(payload.data.line, facts);
      if (!validated.ok) {
        options.onError?.(`validation_${validated.reason}`);
        return { ok: false, code: 'validation_failed' };
      }

      return {
        ok: true,
        line: validated.line,
        provider: providerName,
        model: modelName,
        promptVersion,
      };
    } catch {
      const code = timedOut ? 'timeout' : 'provider_error';
      options.onError?.(code);
      return { ok: false, code };
    } finally {
      clearTimeout(timer);
      active = Math.max(0, active - 1);
    }
  }

  return {
    providerName,
    modelName,
    promptVersion,
    generateLine,
  };
}
