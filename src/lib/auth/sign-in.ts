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

/**
 * ok: let them in. no_account: no app account. no_school: account, but no
 * active school. wrong_school: signed in on another school's page.
 */
export type SignInCheck = "ok" | "no_account" | "no_school" | "wrong_school";

/**
 * `schoolSlug` is set when they signed in on a school's own page,
 * /s/<slug>: only that school's members may sign in there.
 */
export async function checkSignIn(
  db: Db,
  authUser: { id: string; email?: string | null },
  { schoolSlug }: { schoolSlug?: string | null } = {},
): Promise<SignInCheck> {
  const [account] = await rows<{ email: string; platformRole: string | null; verified: boolean; school: string | null }>(db, sql`
    select u.email, u.platform_role as "platformRole", u.email_verified_at is not null as verified,
           (select s.slug from memberships m join schools s on s.id = m.school_id
             where m.user_id = u.id and m.status = 'active' and s.status = 'active' limit 1) as school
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

  if (schoolSlug) return account.school === schoolSlug ? "ok" : account.school ? "wrong_school" : "no_school";
  return account.school || account.platformRole === "super_admin" ? "ok" : "no_school";
}

export type AccountProfile = {
  id: string;
  email: string;
  name: string | null;
  platformRole: string | null;
  /** The active school role, or null (e.g. a platform admin). */
  role: string | null;
  membershipId: string | null;
  schoolId: string | null;
  schoolName: string | null;
  schoolSlug: string | null;
  schoolCurriculum: string | null;
  /** Students: "password" or "pin" once the school has issued one, else null. */
  secretKind: "password" | "pin" | null;
  /** Students: still holding the secret the school issued, which must be changed first. */
  mustChangeSecret: boolean;
};

/** The signed-in person as the app sees them, or null without an account. */
export async function accountProfile(db: Db, userId: string): Promise<AccountProfile | null> {
  const [row] = await rows<AccountProfile>(db, sql`
    select u.id, u.email, u.name, u.platform_role as "platformRole",
           m.role, m.id as "membershipId", s.id as "schoolId", s.name as "schoolName", s.slug as "schoolSlug",
           s.curriculum as "schoolCurriculum",
           cred.kind as "secretKind", coalesce(cred.must_change, false) as "mustChangeSecret"
      from users u
      left join (memberships m join schools s on s.id = m.school_id and s.status = 'active')
             on m.user_id = u.id and m.status = 'active'
      left join lateral (select sc.kind, sc.must_change from students st join student_credentials sc on sc.student_id = st.id
                          where st.user_id = u.id and st.school_id = s.id and m.role = 'student') cred on true
     where u.id = ${userId}`);
  return row ?? null;
}
