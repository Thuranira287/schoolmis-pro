-- Incrementing token_version invalidates every previously issued JWT for a user.
-- Existing users start at version zero; login embeds this value in new tokens.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.users
  ADD CONSTRAINT users_token_version_nonnegative
  CHECK (token_version >= 0);

COMMENT ON COLUMN public.users.token_version IS
  'Monotonic session revocation counter; incremented whenever the account password changes or is reset.';
