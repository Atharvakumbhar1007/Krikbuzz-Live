CREATE TABLE predictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle integer NOT NULL CHECK (cycle >= 1),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'void')),
  actual_runs integer NULL CHECK (actual_runs IS NULL OR actual_runs >= 0),
  actual_bucket text NULL CHECK (actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+')),
  points smallint NULL CHECK (points IS NULL OR points IN (0, 3, 10)),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz NULL,
  CONSTRAINT predictions_unique_pick UNIQUE (match_id, cycle, innings, over_no, user_id),
  CONSTRAINT predictions_state_coherence_chk CHECK (
    (
      status = 'pending'
      AND actual_runs IS NULL
      AND actual_bucket IS NULL
      AND points IS NULL
      AND settled_at IS NULL
    )
    OR (
      status = 'settled'
      AND actual_runs IS NOT NULL
      AND actual_bucket IS NOT NULL
      AND points IS NOT NULL
      AND settled_at IS NOT NULL
      AND settled_at >= created_at
    )
    OR (
      status = 'void'
      AND actual_runs IS NULL
      AND actual_bucket IS NULL
      AND points IS NULL
      AND settled_at IS NOT NULL
      AND settled_at >= created_at
    )
  )
);

-- Lookup indexes for set-based settlement, personal history, and cycle leaderboard aggregation.
CREATE INDEX predictions_pending_settlement_idx
  ON predictions (match_id, cycle, innings, over_no)
  WHERE status = 'pending';

CREATE INDEX predictions_user_history_idx
  ON predictions (match_id, user_id, cycle DESC, innings DESC, over_no DESC);

CREATE INDEX predictions_leaderboard_idx
  ON predictions (match_id, cycle, user_id, points)
  WHERE status = 'settled';
