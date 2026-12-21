CREATE TABLE players (
  id text PRIMARY KEY,
  team text NOT NULL,
  name text NOT NULL,
  batting_position smallint NOT NULL CHECK (batting_position BETWEEN 1 AND 11),
  is_bowler boolean NOT NULL DEFAULT false,
  CONSTRAINT players_team_position_key UNIQUE (team, batting_position),
  CONSTRAINT players_name_chk CHECK (length(btrim(name)) >= 1 AND length(btrim(name)) <= 100)
);

CREATE TABLE matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  home_team text NOT NULL,
  away_team text NOT NULL,
  cycle integer NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  innings smallint NOT NULL DEFAULT 1 CHECK (innings IN (1, 2)),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  current_state jsonb NOT NULL,
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT matches_teams_distinct_chk CHECK (home_team <> away_team)
);

CREATE TABLE innings (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle integer NOT NULL CHECK (cycle >= 1),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  target integer NULL CHECK (target IS NULL OR target >= 1),
  runs integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets smallint NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls smallint NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 120),
  result text NULL,
  winner_team text NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz NULL,
  PRIMARY KEY (match_id, cycle, innings),
  CONSTRAINT innings_teams_distinct_chk CHECK (batting_team <> bowling_team),
  CONSTRAINT innings_target_chk CHECK (
    (innings = 1 AND target IS NULL) OR (innings = 2 AND target IS NOT NULL)
  )
);

CREATE TABLE balls (
  match_id text NOT NULL,
  seq bigint NOT NULL CHECK (seq >= 1),
  cycle integer NOT NULL CHECK (cycle >= 1),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  legal_index_before smallint NOT NULL CHECK (legal_index_before BETWEEN 0 AND 5),
  striker_id text NOT NULL REFERENCES players(id),
  non_striker_id text NOT NULL REFERENCES players(id),
  bowler_id text NOT NULL REFERENCES players(id),
  kind text NOT NULL CHECK (
    kind IN ('dot', '1', '2', '3', '4', '6', 'bowled', 'wide', 'no_ball')
  ),
  bat_runs smallint NOT NULL CHECK (bat_runs IN (0, 1, 2, 3, 4, 6)),
  extras smallint NOT NULL CHECK (extras IN (0, 1)),
  is_legal boolean NOT NULL,
  is_wicket boolean NOT NULL,
  free_hit boolean NOT NULL DEFAULT false,
  dismissed_id text NULL REFERENCES players(id),
  score_after jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, cycle, innings)
    REFERENCES innings(match_id, cycle, innings)
    ON DELETE CASCADE,
  CONSTRAINT balls_batters_distinct_chk CHECK (striker_id <> non_striker_id),
  CONSTRAINT balls_dismissed_consistency_chk CHECK (
    (is_wicket AND dismissed_id IS NOT NULL AND dismissed_id = striker_id)
    OR (NOT is_wicket AND dismissed_id IS NULL)
  ),
  CONSTRAINT balls_no_bowled_on_free_hit_chk CHECK (NOT (kind = 'bowled' AND free_hit)),
  CONSTRAINT balls_outcome_consistency_chk CHECK (
    (kind IN ('wide', 'no_ball') AND NOT is_legal AND extras = 1 AND bat_runs = 0 AND NOT is_wicket)
    OR (kind = 'bowled' AND is_legal AND extras = 0 AND bat_runs = 0 AND is_wicket)
    OR (kind = 'dot' AND is_legal AND extras = 0 AND bat_runs = 0 AND NOT is_wicket)
    OR (kind = '1' AND is_legal AND extras = 0 AND bat_runs = 1 AND NOT is_wicket)
    OR (kind = '2' AND is_legal AND extras = 0 AND bat_runs = 2 AND NOT is_wicket)
    OR (kind = '3' AND is_legal AND extras = 0 AND bat_runs = 3 AND NOT is_wicket)
    OR (kind = '4' AND is_legal AND extras = 0 AND bat_runs = 4 AND NOT is_wicket)
    OR (kind = '6' AND is_legal AND extras = 0 AND bat_runs = 6 AND NOT is_wicket)
  )
);

CREATE INDEX balls_over_history_idx ON balls (match_id, cycle, innings, over_no, seq);

-- Idempotent seed for fictional teams (Deccan Comets vs Coastal Strikers).
INSERT INTO players (id, team, name, batting_position, is_bowler) VALUES
  ('dc-01', 'Deccan Comets', 'Aarav Rao', 1, false),
  ('dc-02', 'Deccan Comets', 'Kabir Menon', 2, false),
  ('dc-03', 'Deccan Comets', 'Rohan Nair', 3, false),
  ('dc-04', 'Deccan Comets', 'Dev Kulkarni', 4, false),
  ('dc-05', 'Deccan Comets', 'Siddharth Joshi', 5, false),
  ('dc-06', 'Deccan Comets', 'Vikram Deshmukh', 6, false),
  ('dc-07', 'Deccan Comets', 'Nikhil Iyer', 7, true),
  ('dc-08', 'Deccan Comets', 'Pranav Shetty', 8, true),
  ('dc-09', 'Deccan Comets', 'Arjun Reddy', 9, true),
  ('dc-10', 'Deccan Comets', 'Tanmay Verma', 10, true),
  ('dc-11', 'Deccan Comets', 'Karan Malhotra', 11, true),
  ('cs-01', 'Coastal Strikers', 'Vivek Shah', 1, false),
  ('cs-02', 'Coastal Strikers', 'Ishan Kapoor', 2, false),
  ('cs-03', 'Coastal Strikers', 'Raghav Bhat', 3, false),
  ('cs-04', 'Coastal Strikers', 'Harsh Patel', 4, false),
  ('cs-05', 'Coastal Strikers', 'Aditya Sen', 5, false),
  ('cs-06', 'Coastal Strikers', 'Gaurav Bose', 6, false),
  ('cs-07', 'Coastal Strikers', 'Omkar Sawant', 7, true),
  ('cs-08', 'Coastal Strikers', 'Manav Gill', 8, true),
  ('cs-09', 'Coastal Strikers', 'Yash Choudhary', 9, true),
  ('cs-10', 'Coastal Strikers', 'Tarun Das', 10, true),
  ('cs-11', 'Coastal Strikers', 'Varun Hegde', 11, true)
ON CONFLICT (id) DO NOTHING;

-- Idempotent seed for demo match row (never overwrites existing match state).
INSERT INTO matches (
  id,
  title,
  home_team,
  away_team,
  cycle,
  innings,
  last_seq,
  current_state,
  next_ball_at
) VALUES (
  'demo',
  'Deccan Comets vs Coastal Strikers',
  'Deccan Comets',
  'Coastal Strikers',
  1,
  1,
  0,
  '{
    "matchId": "demo",
    "title": "Deccan Comets vs Coastal Strikers",
    "homeTeam": "Deccan Comets",
    "awayTeam": "Coastal Strikers",
    "cycle": 1,
    "innings": 1,
    "battingTeam": "Deccan Comets",
    "bowlingTeam": "Coastal Strikers",
    "target": null,
    "completedInnings1Runs": null,
    "runs": 0,
    "wickets": 0,
    "legalBalls": 0,
    "freeHit": false,
    "strikerId": "dc-01",
    "nonStrikerId": "dc-02",
    "nextBatterIndex": 2,
    "bowlerId": "cs-07",
    "lastBowlerId": null,
    "bowlerOversCompleted": {},
    "inningsComplete": false,
    "matchComplete": false,
    "lastResult": null,
    "rngState": 20261221
  }'::jsonb,
  now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO innings (
  match_id,
  cycle,
  innings,
  batting_team,
  bowling_team,
  target,
  runs,
  wickets,
  legal_balls
) VALUES (
  'demo',
  1,
  1,
  'Deccan Comets',
  'Coastal Strikers',
  NULL,
  0,
  0,
  0
)
ON CONFLICT (match_id, cycle, innings) DO NOTHING;
