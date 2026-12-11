import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { StudentAuth } from "@/lib/school/credentials";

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

/**
 * The Supabase Auth side of student logins (src/lib/school/credentials.ts):
 * users with an undeliverable address and no password, so Supabase itself
 * can't be used to guess a student's secret.
 */
export const studentAuth: StudentAuth = {
  async createUser(email) {
    const { data, error } = await createAdminClient().auth.admin.createUser({ email, email_confirm: true });
    if (error || !data.user) throw error ?? new Error("Supabase returned no user.");
    return data.user.id;
  },
  async deleteUser(id) {
    const { error } = await createAdminClient().auth.admin.deleteUser(id);
    if (error) throw error;
  },
};

/**
 * A one-time token for a student whose password or PIN the app has just
 * checked. Generating it sends no email; the sign-in route exchanges it for
 * a session straight away (verifyOtp, type "magiclink").
 */
export async function studentSessionToken(email: string): Promise<string> {
  const { data, error } = await createAdminClient().auth.admin.generateLink({ type: "magiclink", email });
  const token = data?.properties?.hashed_token;
  if (error || !token) throw error ?? new Error("Supabase returned no sign-in token.");
  return token;
}
