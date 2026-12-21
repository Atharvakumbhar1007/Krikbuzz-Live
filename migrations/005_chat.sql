-- Continuous match-scoped chat history across demo cycles with an explicit cycle marker.
-- Deliberately uses its own monotonic bigserial ID (independent of balls.seq) and never locks matches.
CREATE TABLE chat_messages (
  id bigserial PRIMARY KEY CHECK (id >= 1),
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle integer NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_text_chk CHECK (
    char_length(text) BETWEEN 1 AND 500
    AND text = btrim(text)
  )
);

CREATE INDEX chat_messages_match_history_idx
  ON chat_messages (match_id, id DESC);
