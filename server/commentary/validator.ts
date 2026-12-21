import type { BallKind } from '../../shared/cricket.js';
import { getTeamPlayers, HOME_TEAM_NAME, AWAY_TEAM_NAME } from '../cricket/teams.js';

export const COMMENTARY_PROMPT_VERSION = 'v1';

export interface CommentaryFacts {
  readonly kind: BallKind;
  readonly batRuns: number;
  readonly extras: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly freeHit: boolean;
}

export function buildCommentaryFactKey(
  facts: CommentaryFacts,
  promptVersion = COMMENTARY_PROMPT_VERSION,
): string {
  return [
    `kind=${facts.kind}`,
    `batRuns=${facts.batRuns}`,
    `extras=${facts.extras}`,
    `isLegal=${facts.isLegal ? 1 : 0}`,
    `isWicket=${facts.isWicket ? 1 : 0}`,
    `freeHit=${facts.freeHit ? 1 : 0}`,
    `pv=${promptVersion}`,
  ].join('|');
}

// Collect player/team name tokens so cached generic delivery-only commentary never invents
// or accidentally bakes in player/team names.
function buildForbiddenNameTokens(): Set<string> {
  const tokens = new Set<string>([
    'deccan',
    'comets',
    'coastal',
    'strikers',
    'india',
    'australia',
    'england',
    'pakistan',
    'mumbai',
    'chennai',
    'kohli',
    'rohit',
    'bumrah',
    'dhoni',
  ]);
  for (const team of [HOME_TEAM_NAME, AWAY_TEAM_NAME]) {
    for (const player of getTeamPlayers(team)) {
      for (const part of player.name.toLowerCase().split(/\s+/)) {
        if (part.length >= 3) {
          tokens.add(part);
        }
      }
    }
  }
  return tokens;
}

const FORBIDDEN_NAME_TOKENS = buildForbiddenNameTokens();

// Reject unsupported shot directions, pitch locations, weather, crowd, or dismissal types
// that are NOT present in delivery-only facts.
const UNSUPPORTED_DETAIL_REGEX =
  /\b(?:cover\s+drive|pull\s+shot|hook|cut\s+shot|sweep|scoop|yorker|bouncer|full\s+toss|half[- ]volley|good\s+length|short\s+ball|mid[- ]off|mid[- ]on|mid[- ]wicket|deep\s+square|long[- ]off|long[- ]on|third\s+man|fine\s+leg|slip|gully|point|covers|straight\s+down\s+the\s+ground|off\s+side|leg\s+side|stumps?\s+cartwheel|pitch|seam|swing|spin|turn|bounce|rain|weather|sunny|wind|dew|crowd|stadium|fans|roar|cheer|lbw|caught|catch|run\s+out|stumped|hit\s+wicket|bye|leg\s+bye)\b/i;

const NUMBER_WORD_VALUES: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

export type CommentaryValidationResult =
  | { ok: true; line: string }
  | { ok: false; reason: string };

export function validateCommentaryLine(
  rawLine: string,
  facts: CommentaryFacts,
): CommentaryValidationResult {
  if (typeof rawLine !== 'string') {
    return { ok: false, reason: 'not_string' };
  }
  if (/[\r\n]/.test(rawLine)) {
    return { ok: false, reason: 'multiline' };
  }
  const line = rawLine.trim();
  if (line.length < 8) {
    return { ok: false, reason: 'too_short' };
  }
  if (line.length > 160) {
    return { ok: false, reason: 'too_long' };
  }
  if (!/[.!]$/.test(line)) {
    return { ok: false, reason: 'missing_sentence_terminator' };
  }
  // Ensure single short sentence (no multiple sentence breaks).
  const terminators = line.match(/[.!?]+/g) ?? [];
  if (terminators.length !== 1) {
    return { ok: false, reason: 'not_single_sentence' };
  }
  if (/[<>`*_#]|https?:\/\//i.test(line)) {
    return { ok: false, reason: 'forbidden_markup_or_url' };
  }
  if (UNSUPPORTED_DETAIL_REGEX.test(line)) {
    return { ok: false, reason: 'unsupported_detail' };
  }

  const lower = line.toLowerCase();
  const wordTokens = lower.match(/[a-z]+/g) ?? [];
  for (const token of wordTokens) {
    if (FORBIDDEN_NAME_TOKENS.has(token)) {
      return { ok: false, reason: 'forbidden_name' };
    }
  }

  // Validate numeric tokens strictly against the delivery's factual numbers.
  const allowedNumbers = new Set<number>([facts.batRuns + facts.extras]);
  if (facts.batRuns > 0) allowedNumbers.add(facts.batRuns);
  if (facts.extras > 0) allowedNumbers.add(facts.extras);
  if (facts.kind === 'dot' || facts.kind === 'bowled') allowedNumbers.add(0);

  const digitMatches = line.match(/\d+/g) ?? [];
  for (const d of digitMatches) {
    if (!allowedNumbers.has(Number(d))) {
      return { ok: false, reason: 'wrong_number' };
    }
  }
  for (const token of wordTokens) {
    const val = NUMBER_WORD_VALUES[token];
    if (val !== undefined && !allowedNumbers.has(val)) {
      return { ok: false, reason: 'wrong_number_word' };
    }
  }

  // Outcome consistency checks (never allow contradictory outcomes).
  const mentionsWicket = /\b(?:wicket|bowled|dismissed|out)\b/.test(lower);
  const mentionsWide = /\bwide\b/.test(lower);
  const mentionsNoBall = /\bno[- ]ball\b/.test(lower);
  const mentionsFour = /\b(?:four|4)\b/.test(lower);
  const mentionsSix = /\b(?:six|6)\b/.test(lower);
  const mentionsSingle = /\b(?:single|1\s+run|one\s+run)\b/.test(lower);
  const mentionsTwo = /\b(?:two\s+runs?|2\s+runs?|brace|double)\b/.test(lower);
  const mentionsThree = /\b(?:three\s+runs?|3\s+runs?|triple)\b/.test(lower);
  const mentionsDot = /\b(?:dot(?:\s+ball)?|no\s+runs?|zero\s+runs?)\b/.test(lower);

  switch (facts.kind) {
    case 'bowled':
      if (!mentionsWicket) return { ok: false, reason: 'missing_wicket' };
      if (mentionsWide || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case 'wide':
      if (!mentionsWide) return { ok: false, reason: 'missing_wide' };
      if (mentionsWicket || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      // Never credit extras to a batter.
      if (/\b(?:batter|striker|batsman)\b/.test(lower)) {
        return { ok: false, reason: 'extra_credited_to_batter' };
      }
      break;
    case 'no_ball':
      if (!mentionsNoBall) return { ok: false, reason: 'missing_no_ball' };
      if (mentionsWicket || mentionsWide || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      if (/\b(?:batter|striker|batsman)\b/.test(lower)) {
        return { ok: false, reason: 'extra_credited_to_batter' };
      }
      break;
    case 'dot':
      if (!mentionsDot) return { ok: false, reason: 'missing_dot' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case '1':
      if (!mentionsSingle) return { ok: false, reason: 'missing_one_run' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case '2':
      if (!mentionsTwo) return { ok: false, reason: 'missing_two_runs' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case '3':
      if (!mentionsThree) return { ok: false, reason: 'missing_three_runs' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsFour || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case '4':
      if (!mentionsFour) return { ok: false, reason: 'missing_four' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsSix) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
    case '6':
      if (!mentionsSix) return { ok: false, reason: 'missing_six' };
      if (mentionsWicket || mentionsWide || mentionsNoBall || mentionsFour) {
        return { ok: false, reason: 'contradictory_outcome' };
      }
      break;
  }

  // A required outcome can appear alongside a second, conflicting outcome.
  const extra = facts.kind === 'wide' || facts.kind === 'no_ball';
  if (
    (mentionsSingle && facts.kind !== '1' && (!extra || /\bsingle\b/.test(lower))) ||
    (mentionsTwo && facts.kind !== '2') ||
    (mentionsThree && facts.kind !== '3') ||
    (mentionsDot && facts.kind !== 'dot' && facts.kind !== 'bowled')
  ) {
    return { ok: false, reason: 'contradictory_outcome' };
  }
  if (
    (!facts.freeHit && facts.kind !== 'no_ball' && /\bfree[- ]hit\b/.test(lower)) ||
    /\b(?:wins?|won|victory|match[- ]winning|century|target)\b/.test(lower)
  ) {
    return { ok: false, reason: 'unsupported_detail' };
  }
  return { ok: true, line };
}
