export type ModerationCategory =
  | 'none'
  | 'hate'
  | 'harassment'
  | 'threat'
  | 'sexual_abuse'
  | 'profanity_targeted'
  | 'self_harm';

export type ModerationUnavailableReason =
  | 'missing_credentials'
  | 'timeout'
  | 'rate_limited'
  | 'malformed_output'
  | 'provider_error'
  | 'concurrency_limit';

export type ModerationOutcome =
  | {
      decision: 'allow';
      source: 'llm';
      provider: string;
      model: string;
    }
  | {
      decision: 'block';
      source: 'deterministic' | 'llm';
      provider: string;
      model: string;
      category: Exclude<ModerationCategory, 'none'>;
    }
  | {
      decision: 'unavailable';
      provider: string;
      model: string;
      reason: ModerationUnavailableReason;
    };

export interface ModerationProvider {
  readonly providerName: string;
  readonly modelName: string;
  moderateText: (text: string) => Promise<ModerationOutcome>;
}

export interface ChatModerator {
  moderate: (text: string) => Promise<ModerationOutcome>;
}
