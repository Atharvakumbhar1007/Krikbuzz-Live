CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_email_normalized_chk CHECK (
    email = lower(btrim(email))
    AND length(email) >= 3
    AND length(email) <= 320
  ),
  CONSTRAINT users_display_name_chk CHECK (
    length(btrim(display_name)) >= 1
    AND length(btrim(display_name)) <= 100
  ),
  CONSTRAINT users_password_hash_chk CHECK (length(password_hash) > 0),
  CONSTRAINT users_role_chk CHECK (role IN ('fan', 'admin'))
);
