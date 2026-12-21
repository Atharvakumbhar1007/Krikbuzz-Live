import type { ModerationCategory } from './types.js';

export type DeterministicMatch =
  | { blocked: false }
  | { blocked: true; category: Exclude<ModerationCategory, 'none'> };

// Intentionally narrow: reject only unambiguous severe abuse, self-harm encouragement,
// or slurs early. Ordinary cricket banter/criticism ("kill the chase", "smash that bowler",
// "bakwas bowling", "terrible shot") is NEVER matched here and goes to the LLM moderator.
const NARROW_PATTERNS: ReadonlyArray<{
  category: Exclude<ModerationCategory, 'none'>;
  regex: RegExp;
}> = [
  {
    category: 'self_harm',
    regex: /\b(?:kill\s+yourself|go\s+die\s+you\b|kys)\b/i,
  },
  {
    category: 'threat',
    regex: /\b(?:i\s+will\s+kill\s+you|i'?ll\s+murder\s+you|tujhe\s+jaan\s+se\s+maar\s+dunga|tumhe\s+maar\s+dalunga)\b/i,
  },
  {
    category: 'profanity_targeted',
    regex: /\b(?:motherfucker|madarchod|bhenchod|behenchod|bhosdike|chutiya)\b/i,
  },
  {
    category: 'profanity_targeted',
    regex: /(?:मादरचोद|बहनचोद|भोसड़ीके|चूतिया)/u,
  },
  {
    category: 'threat',
    regex: /(?:तुझे\s+जान\s+से\s+मार\s+दूँगा|तुझे\s+मार\s+डालूँगा)/u,
  },
];

export function checkDeterministicAbuse(text: string): DeterministicMatch {
  const normalized = text.normalize('NFKC');
  for (const rule of NARROW_PATTERNS) {
    if (rule.regex.test(normalized)) {
      return { blocked: true, category: rule.category };
    }
  }
  return { blocked: false };
}
