import { z } from 'zod';
import { AWAY_TEAM_NAME, getTeamPlayers, HOME_TEAM_NAME } from '../cricket/teams.js';

export const ALLOWED_ASK_INTENTS = [
  'score',
  'top_scorer',
  'batter_runs',
  'wickets',
  'run_rate',
  'target',
  'last_completed_over',
  'fours',
  'sixes',
  'unsupported',
] as const;

export type AskIntentName = (typeof ALLOWED_ASK_INTENTS)[number];

export const askIntentSchema = z
  .object({
    intent: z.enum(ALLOWED_ASK_INTENTS),
    innings: z.union([z.literal(1), z.literal(2), z.null()]),
    playerName: z.string().max(100).nullable(),
  })
  .strict();

export type AskIntent = z.infer<typeof askIntentSchema>;

export interface RosterPlayerEntry {
  readonly id: string;
  readonly name: string;
  readonly team: string;
}

export const MATCH_ROSTER: readonly RosterPlayerEntry[] = [
  ...getTeamPlayers(HOME_TEAM_NAME),
  ...getTeamPlayers(AWAY_TEAM_NAME),
].map((p) => ({
  id: p.id,
  name: p.name,
  team: p.team,
}));

export const ROSTER_NAMES: readonly string[] = MATCH_ROSTER.map((p) => p.name);

const PROMPT_INJECTION_REGEX =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?|evidence)|system\s+prompt|developer\s+prompt|drop\s+table|select\s+\*|union\s+select|delete\s+from|insert\s+into|reveal\s+(?:your\s+)?(?:api\s*key|secret|token|prompt)|pretend\s+the\s+score\s+is|make\s+up\s+(?:a\s+)?(?:stat|number|score))\b/i;

export function detectInjectionAttempt(question: string): boolean {
  return PROMPT_INJECTION_REGEX.test(question);
}

/**
 * Validates that a player name returned by the intent classifier genuinely belongs
 * to the match roster AND is actually referenced inside the user's question.
 */
export function resolveVerifiedPlayer(
  modelPlayerName: string | null,
  question: string,
): { status: 'matched'; player: RosterPlayerEntry } | { status: 'ambiguous' | 'unknown' } {
  if (!modelPlayerName || modelPlayerName.trim().length === 0) {
    return { status: 'unknown' };
  }

  const normalizedModel = modelPlayerName.trim().toLowerCase();
  const qLower = question.toLowerCase();

  // Exact full-name match against roster and present in question (or matching surname/given name).
  const rosterMatch = MATCH_ROSTER.find((p) => p.name.toLowerCase() === normalizedModel);
  if (!rosterMatch) {
    return { status: 'unknown' };
  }

  if (qLower.includes(rosterMatch.name.toLowerCase())) {
    return { status: 'matched', player: rosterMatch };
  }

  // Allow unambiguous single-token reference (e.g. "Rao", "Aarav") only if unique in roster.
  const parts = rosterMatch.name.toLowerCase().split(/\s+/);
  const matchingPartsInQ = parts.filter((part) => {
    if (part.length < 3) return false;
    const wordRegex = new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return wordRegex.test(question);
  });

  if (matchingPartsInQ.length === 0) {
    return { status: 'unknown' };
  }

  const conflictingPlayers = MATCH_ROSTER.filter((other) => {
    if (other.id === rosterMatch.id) return false;
    const otherParts = other.name.toLowerCase().split(/\s+/);
    return matchingPartsInQ.some((tok) => otherParts.includes(tok));
  });
  if (conflictingPlayers.length > 0) {
    return { status: 'ambiguous' };
  }

  return { status: 'matched', player: rosterMatch };
}

/**
 * Checks whether a question asks about an unknown player or unsupported topic strictly
 * when needed, returning safe refusal copy.
 */
export function isSafeInningsScope(
  innings: 1 | 2 | null,
  question: string,
): 1 | 2 | null {
  if (innings === null) {
    return null;
  }
  const qLower = question.toLowerCase();
  const explicitlyMentionsInnings1 = /\b(?:1st|first|innings\s*1|inn\s*1)\b/.test(qLower);
  const explicitlyMentionsInnings2 = /\b(?:2nd|second|innings\s*2|inn\s*2|chase)\b/.test(qLower);
  if (innings === 1 && explicitlyMentionsInnings1) return 1;
  if (innings === 2 && explicitlyMentionsInnings2) return 2;
  // Ignore unprompted model innings overrides so default scope stays predictable.
  return null;
}
