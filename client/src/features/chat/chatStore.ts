import {
  countUnicodeCodePoints,
  MAX_CHAT_CODE_POINTS,
  type ChatMessageDto,
} from '../../../../shared/contracts.js';

export const MAX_RETAINED_CHAT_MESSAGES = 200;

export { countUnicodeCodePoints, MAX_CHAT_CODE_POINTS };

export function mergeChatMessages(
  existing: readonly ChatMessageDto[],
  incoming: readonly ChatMessageDto[],
  maxRetained = MAX_RETAINED_CHAT_MESSAGES,
): ChatMessageDto[] {
  if (incoming.length === 0 && existing.length <= maxRetained) {
    return [...existing];
  }
  const byId = new Map<number, ChatMessageDto>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    byId.set(msg.id, msg);
  }
  const sorted = Array.from(byId.values()).sort((a, b) => a.id - b.id);
  if (sorted.length <= maxRetained) {
    return sorted;
  }
  return sorted.slice(sorted.length - maxRetained);
}
