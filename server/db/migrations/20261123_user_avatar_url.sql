BEGIN;
SELECT set_config('app.is_super_admin', 'true', true);

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

COMMIT;
