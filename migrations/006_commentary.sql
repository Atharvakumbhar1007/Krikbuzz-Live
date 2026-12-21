-- Durable per-delivery AI commentary jobs and finite generic outcome variant cache.
-- Preserves migrations 001–005 untouched.
CREATE TABLE commentary (
  match_id text NOT NULL,
  seq bigint NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  lease_expires_at timestamptz NULL,
  line text NULL,
  provider text NULL,
  model text NULL,
  prompt_version text NULL,
  provenance text NULL CHECK (provenance IS NULL OR provenance IN ('fresh', 'cache_reused')),
  last_error_code text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NULL,
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, seq)
    REFERENCES balls(match_id, seq)
    ON DELETE CASCADE,
  CONSTRAINT commentary_state_coherence_chk CHECK (
    (
      status = 'completed'
      AND line IS NOT NULL
      AND char_length(btrim(line)) BETWEEN 1 AND 180
      AND provider IS NOT NULL
      AND model IS NOT NULL
      AND prompt_version IS NOT NULL
      AND provenance IS NOT NULL
      AND completed_at IS NOT NULL
      AND lease_expires_at IS NULL
    )
    OR (
      status = 'processing'
      AND line IS NULL
      AND completed_at IS NULL
      AND lease_expires_at IS NOT NULL
    )
    OR (
      status IN ('pending', 'failed')
      AND line IS NULL
      AND completed_at IS NULL
      AND lease_expires_at IS NULL
    )
  )
);

-- Supports claiming due jobs and recovering expired processing leases, prioritizing recent balls.
CREATE INDEX commentary_due_jobs_idx
  ON commentary (next_retry_at ASC, seq DESC)
  WHERE status IN ('pending', 'processing');

-- Finite persistent cache of real model-generated, validated generic delivery-only commentary lines.
-- Never stores player names, team names, scores, or fan chat text.
CREATE TABLE commentary_variant_cache (
  fact_key text NOT NULL,
  variant_index smallint NOT NULL CHECK (variant_index BETWEEN 0 AND 19),
  line text NOT NULL CHECK (char_length(btrim(line)) BETWEEN 1 AND 180),
  provider text NOT NULL,
  model text NOT NULL,
  prompt_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fact_key, variant_index)
);
