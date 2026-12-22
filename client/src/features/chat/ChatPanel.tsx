import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { ChatMessageDto } from '../../../../shared/contracts';
import { Avatar } from '../../components/ui/Avatar';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/Skeleton';
import type { AuthSession } from '../auth/authContextValue';
import { countUnicodeCodePoints, MAX_CHAT_CODE_POINTS } from './chatStore';
import type { ChatFeedbackState } from './useChat';
import styles from './ChatPanel.module.css';

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface ChatPanelProps {
  id?: string;
  session: AuthSession | null;
  isConnectionReady: boolean;
  messages: readonly ChatMessageDto[];
  hasMore: boolean;
  loading: boolean;
  loadingOlder: boolean;
  loadError: string | null;
  sending: boolean;
  feedback: ChatFeedbackState | null;
  cooldownSeconds: number;
  announcement: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => Promise<boolean>;
  onLoadOlder: () => Promise<void>;
  onRetryLoad: () => void;
  onSignInRequested: () => void;
}

export function ChatPanel({
  id,
  session,
  isConnectionReady,
  messages,
  hasMore,
  loading,
  loadingOlder,
  loadError,
  sending,
  feedback,
  cooldownSeconds,
  announcement,
  draft,
  onDraftChange,
  onSend,
  onLoadOlder,
  onRetryLoad,
  onSignInRequested,
}: ChatPanelProps) {
  const headingId = useId();
  const textareaId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const lastBottomIdRef = useRef<number>(0);

  const codePointCount = countUnicodeCodePoints(draft);
  const trimmedLength = draft.trim().length;
  const overLimit = codePointCount > MAX_CHAT_CODE_POINTS;

  const canSend =
    Boolean(session) &&
    isConnectionReady &&
    !sending &&
    cooldownSeconds === 0 &&
    trimmedLength > 0 &&
    !overLimit;

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 48;
    pinnedToBottomRef.current = nearBottom;
    if (nearBottom) {
      setUnreadBelow(0);
    }
  }

  useEffect(() => {
    const newest = messages[messages.length - 1];
    if (!newest) {
      lastBottomIdRef.current = 0;
      return;
    }
    const prevNewestId = lastBottomIdRef.current;
    if (newest.id === prevNewestId) {
      return;
    }
    lastBottomIdRef.current = newest.id;

    const el = listRef.current;
    if (!el) return;

    if (prevNewestId === 0 || pinnedToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    queueMicrotask(() => {
      setUnreadBelow((count) => count + 1);
    });
  }, [messages]);

  function jumpToLatest() {
    const el = listRef.current;
    if (!el) return;
    pinnedToBottomRef.current = true;
    setUnreadBelow(0);
    el.scrollTop = el.scrollHeight;
  }

  async function triggerSend() {
    if (!canSend) return;
    const sent = await onSend(draft);
    if (sent) {
      pinnedToBottomRef.current = true;
      setUnreadBelow(0);
      queueMicrotask(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void triggerSend();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing) {
        return;
      }
      event.preventDefault();
      void triggerSend();
    }
  }

  return (
    <section id={id} className={styles.card} aria-labelledby={headingId}>
      <div className={styles.cardHeader}>
        <div className={styles.titleGroup}>
          <span className={styles.iconBox}>
            <Icon name="chat" size={16} />
          </span>
          <h2 id={headingId} className={styles.cardTitle}>
            Fan chat
          </h2>
        </div>
        <span className={styles.scopePill}>Moderated</span>
      </div>

      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <div className={styles.viewportWrap}>
        <div
          ref={listRef}
          className={styles.messageViewport}
          onScroll={handleScroll}
          role="log"
          aria-live="off"
          aria-label="Match chat messages"
        >
          {hasMore && (
            <button
              type="button"
              className={styles.loadOlderButton}
              disabled={loadingOlder}
              onClick={() => {
                void onLoadOlder();
              }}
            >
              {loadingOlder ? 'Loading earlier…' : 'Load earlier messages'}
            </button>
          )}

          {loading && messages.length === 0 ? (
            <div style={{ display: 'grid', gap: '8px' }} aria-label="Loading chat">
              <Skeleton height="44px" />
              <Skeleton height="44px" />
            </div>
          ) : loadError && messages.length === 0 ? (
            <div className={styles.inlineError}>
              <p className={styles.warnText}>{loadError}</p>
              <button type="button" className={styles.secondaryButton} onClick={onRetryLoad}>
                Retry
              </button>
            </div>
          ) : messages.length === 0 ? (
            <EmptyState
              icon="chat"
              title="Quiet stands so far"
              description="No messages yet. Share a friendly take on the match once signed in."
            />
          ) : (
            <ul className={styles.messageList}>
              {messages.map((msg) => {
                const isSelf = session !== null && msg.userId === session.user.id;
                return (
                  <li
                    key={msg.id}
                    className={styles.messageItem}
                    data-self={isSelf ? 'true' : 'false'}
                  >
                    <Avatar
                      name={msg.name}
                      size="sm"
                      tone={isSelf ? 'emerald' : undefined}
                    />
                    <div className={styles.messageBody}>
                      <div className={styles.messageMeta}>
                        <span className={styles.authorName}>
                          {msg.name}
                          {isSelf && <span className={styles.youChip}>You</span>}
                        </span>
                        <span className={styles.messageTime}>
                          Cyc {msg.cycle} · {formatMessageTime(msg.createdAt)}
                        </span>
                      </div>
                      <p className={styles.messageText}>{msg.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {unreadBelow > 0 && (
          <button type="button" className={styles.jumpButton} onClick={jumpToLatest}>
            Jump to latest ({unreadBelow} new)
          </button>
        )}
      </div>

      {loadError && messages.length > 0 && (
        <div className={styles.inlineError}>
          <span className={styles.warnText}>{loadError}</span>
          <button type="button" className={styles.linkButton} onClick={onRetryLoad}>
            Retry
          </button>
        </div>
      )}

      {!session ? (
        <div className={styles.signInBox}>
          <p className={styles.signInText}>
            {isConnectionReady
              ? 'Chat is open to read. Sign in to join the conversation.'
              : 'Sending chat messages requires a live internet connection and is unavailable while offline or syncing.'}
          </p>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={!isConnectionReady}
            onClick={onSignInRequested}
          >
            Sign in to chat
          </button>
        </div>
      ) : (
        <form className={styles.composer} onSubmit={handleSubmit}>
          <label htmlFor={textareaId} className={styles.srOnly}>
            Write a chat message
          </label>
          <textarea
            id={textareaId}
            rows={2}
            value={draft}
            disabled={sending || !isConnectionReady}
            placeholder={
              isConnectionReady
                ? 'Talk cricket (English, हिंदी, or Hinglish)…'
                : 'Offline — reconnect to send messages'
            }
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
            className={styles.textarea}
            aria-invalid={overLimit ? true : undefined}
          />

          <div className={styles.composerFooter}>
            <span className={styles.charCount} data-over={overLimit ? 'true' : 'false'}>
              {codePointCount}/{MAX_CHAT_CODE_POINTS} · Enter sends, Shift+Enter newline
            </span>
            <button type="submit" className={styles.sendButton} disabled={!canSend}>
              <Icon name="send" size={14} />
              <span>
                {cooldownSeconds > 0
                  ? `Wait ${cooldownSeconds}s`
                  : sending
                    ? 'Sending…'
                    : 'Send'}
              </span>
            </button>
          </div>
        </form>
      )}

      {!isConnectionReady && session && (
        <p className={styles.warnText}>
          Offline or reconnecting — sending is paused until live connection returns.
        </p>
      )}

      {feedback && (
        <div
          className={styles.feedbackBanner}
          data-tone={feedback.tone}
          role="alert"
        >
          {feedback.tone === 'cooldown' && cooldownSeconds > 0
            ? `${feedback.text} Try again in ${cooldownSeconds}s.`
            : feedback.text}
        </div>
      )}
    </section>
  );
}
