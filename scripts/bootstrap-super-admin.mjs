/**
 * Make an email the platform super-admin (M2 step 3; run once at
 * switch-over, step 8). Safe to run again.
 *
 *   node --env-file=.env.local scripts/bootstrap-super-admin.mjs you@example.com
 *
 * Needs DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 * Creates the Supabase Auth user if needed (no email is sent), then the app
 * account with platform_role = 'super_admin'. Per decision D2 this account
 * has no school; use a second email as a test school's admin.
 */
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: node --env-file=.env.local scripts/bootstrap-super-admin.mjs <email>");
  process.exit(1);
}
const { DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!DATABASE_URL || !NEXT_PUBLIC_SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Set DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const supabase = createClient(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { error } = await supabase.auth.admin.createUser({ email, email_confirm: true });
if (error && error.code !== "email_exists") {
  console.error("Couldn't create the Supabase Auth user:", error.message);
  process.exit(1);
}

const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  const [authUser] = await sql`select id from auth.users where lower(email) = ${email}`;
  if (!authUser) throw new Error("The Supabase Auth user wasn't found after creating it.");
  await sql.begin(async (tx) => {
    await tx`insert into users (id, email, platform_role, email_verified_at)
             values (${authUser.id}, ${email}, 'super_admin', now())
             on conflict (id) do update set platform_role = 'super_admin'`;
    await tx`insert into audit_log (actor_id, actor_email, action, target_type, target_id, details)
             values (${authUser.id}, ${email}, 'platform.super_admin_granted', 'user', ${authUser.id}, ${sql.json({ via: "bootstrap script" })})`;
  });
  console.log(`${email} is now the platform super-admin. Sign in at /auth, then open /admin.`);
} finally {
  await sql.end();
}
