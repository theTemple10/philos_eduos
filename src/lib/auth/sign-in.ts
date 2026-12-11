/**
 * What happens to a Supabase session once someone signs in (M2 group 5, #15).
 *
 * Onboarding is invite-only: an app account (`users` row) and its school
 * membership are created by an invite, never by signing in. So a sign-in is
 * only let through when the person already has an account and either an
 * active membership in an active school or a platform role. Everyone else
 * is signed straight back out with a message saying why.
 *
 * This is the front door only. Every school API route checks the
 * membership again through requirePermission.
 *
 * No "@/" imports, so `npm run test:db` can run it.
 */
import { sql } from "drizzle-orm";
import { pgError, rows, type Db } from "../school/common.ts";

/** ok: let them in. no_account: no app account. no_school: account, but no active school. */
export type SignInCheck = "ok" | "no_account" | "no_school";

export async function checkSignIn(db: Db, authUser: { id: string; email?: string | null }): Promise<SignInCheck> {
  const [account] = await rows<{ email: string; platformRole: string | null; verified: boolean; hasSchool: boolean }>(db, sql`
    select u.email, u.platform_role as "platformRole", u.email_verified_at is not null as verified,
           exists (select 1 from memberships m join schools s on s.id = m.school_id
                    where m.user_id = u.id and m.status = 'active' and s.status = 'active') as "hasSchool"
      from users u where u.id = ${authUser.id}`);
  if (!account) return "no_account";

  // Opening the emailed link or entering its code proves they own the address.
  if (!account.verified) {
    await db.execute(sql`update users set email_verified_at = now() where id = ${authUser.id} and email_verified_at is null`);
  }

  // After a confirmed email change, Supabase holds the new address; follow it.
  const authEmail = authUser.email?.trim();
  if (authEmail && authEmail.toLowerCase() !== account.email.toLowerCase()) {
    try {
      await db.execute(sql`update users set email = ${authEmail} where id = ${authUser.id}`);
    } catch (err) {
      // Another account already uses that address: keep the old one and say so in the logs.
      if (pgError(err).code !== "23505") throw err;
      console.warn("Sign-in: email change not copied, address already taken", authUser.id);
    }
  }

  return account.hasSchool || account.platformRole === "super_admin" ? "ok" : "no_school";
}
