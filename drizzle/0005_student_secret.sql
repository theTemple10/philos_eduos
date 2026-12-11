-- M2 step 6 (#28): student passwords and PINs are checked by the app, not
-- by Supabase Auth, so the lockout can't be bypassed. The table is empty
-- until this step, so NOT NULL needs no default.
ALTER TABLE "student_credentials" ADD COLUMN "secret_hash" text NOT NULL;