import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase client with the service-role key. **Server only**: it bypasses
 * Row Level Security and Storage policies, so every caller must do its own
 * authorization first (tenant, role and path checks).
 *
 * Used for Storage (learning-material files, issue #4) and for creating the
 * Supabase Auth user behind an accepted invite (M2 step 3).
 */
let admin: SupabaseClient | null = null;

export function createAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("createAdminClient must never run in the browser.");
  }
  if (admin) return admin;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (storage and invites need them).");
  }
  admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

/**
 * Make sure a Supabase Auth user exists for this email, so an invited person
 * can be sent a sign-in code while public sign-up stays switched off. Only
 * call it after the invite code and email have been checked. Signing in
 * still needs the code or link emailed to that address.
 */
export async function ensureAuthUser(email: string): Promise<void> {
  const { error } = await createAdminClient().auth.admin.createUser({ email, email_confirm: true });
  if (error && error.code !== "email_exists") throw error;
}
