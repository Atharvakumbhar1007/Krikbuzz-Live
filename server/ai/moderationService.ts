import { checkDeterministicAbuse } from './deterministicFilter.js';
import type { ChatModerator, ModerationOutcome, ModerationProvider } from './types.js';

export function createChatModerator(provider: ModerationProvider): ChatModerator {
  async function moderate(text: string): Promise<ModerationOutcome> {
    const fastCheck = checkDeterministicAbuse(text);
    if (fastCheck.blocked) {
      return {
        decision: 'block',
        source: 'deterministic',
        provider: 'deterministic_filter',
        model: 'narrow_v1',
        category: fastCheck.category,
      };
    }

    // All remaining messages require an authoritative LLM verdict; fail closed on any error.
    try {
      const outcome = await provider.moderateText(text);
      if (outcome.decision === 'allow' || outcome.decision === 'block') {
        return outcome;
      }
      return outcome;
    } catch {
      return {
        decision: 'unavailable',
        provider: provider.providerName,
        model: provider.modelName,
        reason: 'provider_error',
      };
    }
  }

  return { moderate };
}
