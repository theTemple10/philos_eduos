/**
 * Student logins (M2 step 6, #28, D4): an admission number with a password
 * (secondary) or a 6-digit PIN (primary). No email is ever sent to a student.
 *
 * - The registrar (`credentials:manage`) issues or resets a login. The new
 *   secret is shown once, to be handed over on paper, and the student must
 *   change it the first time they sign in.
 * - Each wrong guess counts, at sign-in and when changing it. After
 *   MAX_ATTEMPTS in a row the login is locked for LOCK_MINUTES.
 *   `credentials:unlock` (registrar; teachers for their own classes) lifts
 *   it sooner.
 * - Only a hash is stored (../auth/secret.ts). The student's Supabase user
 *   has no password, so this is the only way in and the lockout always
 *   applies. The sign-in route then opens the Supabase session itself.
 *
 * Issuing, resets, changes, unlocks and lockouts are audited; secrets never are.
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { SECRET_KINDS, generateSecret, hashSecret, secretProblem, verifySecret, type SecretKind } from "../auth/secret.ts";
import { auditLog } from "../db/v2/schema.ts";
import { asBody, fail, notFound, ok, readOneOf, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { studentReach } from "./students.ts";

export const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 30;

/**
 * Students' Supabase users need an address but never receive mail: `.invalid`
 * can't be delivered to (RFC 2606). Random, so it can't be guessed either.
 */
export const STUDENT_LOGIN_DOMAIN = "students.philos-eduos.invalid";
export const studentLoginEmail = (studentId: string) =>
  `s-${studentId.slice(0, 8)}-${randomBytes(6).toString("hex")}@${STUDENT_LOGIN_DOMAIN}`;

/** Creates and removes the Supabase Auth user behind a student login. */
export type StudentAuth = {
  /** A new Supabase Auth user with no password; returns its id. */
  createUser(email: string): Promise<string>;
  deleteUser(id: string): Promise<void>;
};

export type CredentialRow = {
  studentId: string;
  admissionNo: string;
  name: string;
  classId: string | null;
  className: string | null;
  hasLogin: boolean;
  kind: SecretKind | null;
  mustChange: boolean | null;
  failedAttempts: number | null;
  locked: boolean;
  lockedUntil: string | null;
  issuedAt: string | null;
};

export type IssuedCredential = {
  studentId: string;
  admissionNo: string;
  name: string;
  kind: SecretKind;
  /** Shown once, never stored. */
  secret: string;
  /** A login already existed and this replaced its secret. */
  reset: boolean;
};

const WRONG = "That admission number and password or PIN don't match.";
const lockedMessage = (minutes: number) =>
  `Too many wrong tries. This login is locked for ${minutes} more minute${minutes === 1 ? "" : "s"}. ` +
  "Your teacher or the school office can unlock it sooner.";

function audit(schoolId: string, actor: Actor | null, action: string, studentId: string, details: Record<string, unknown>) {
  return {
    schoolId,
    actorId: actor?.userId ?? null,
    actorEmail: actor?.email ?? null,
    action,
    targetType: "student",
    targetId: studentId,
    details,
  };
}

// ---------------------------------------------------------------- the registrar's list

/** Active students in reach with their login state, optionally one class's current roster. */
export function listCredentials(db: Db, actor: Actor, scope: Scope, input: { classId?: unknown } = {}): Promise<Result<CredentialRow[]>> {
  return run(async () => {
    const classId = readUuid({ classId: input.classId ?? undefined }, "classId");
    return ok(
      await rows<CredentialRow>(
        db,
        sql`select s.id as "studentId", s.admission_no as "admissionNo", s.first_name || ' ' || s.last_name as name,
                   c.id as "classId", c.name as "className", s.user_id is not null as "hasLogin",
                   sc.kind, sc.must_change as "mustChange", sc.failed_attempts as "failedAttempts",
                   coalesce(sc.locked_until > now(), false) as locked,
                   case when sc.locked_until > now() then sc.locked_until end as "lockedUntil",
                   sc.updated_at as "issuedAt"
              from students s
              left join (enrollments e
                         join academic_sessions a on a.id = e.session_id and a.is_current
                         join classes c on c.id = e.class_id) on e.student_id = s.id
              left join student_credentials sc on sc.student_id = s.id
             where s.school_id = ${actor.schoolId} and s.status = 'active'
               and ${studentReach(actor, scope)}
               ${classId ? sql`and c.id = ${classId}` : sql``}
             order by c.name nulls last, s.last_name, s.first_name, s.admission_no`,
      ),
    );
  });
}

// ---------------------------------------------------------------- issue and reset

/**
 * Body: { studentId, kind: "password" | "pin" }. Creates the student's login
 * if they have none, or replaces the secret (and clears any lock) if they do.
 */
export function issueCredential(db: Db, actor: Actor, input: unknown, auth: StudentAuth): Promise<Result<IssuedCredential>> {
  return run(async () => {
    const body = asBody(input);
    const studentId = readUuid(body, "studentId", { required: true })!;
    const kind = readOneOf(body, "kind", SECRET_KINDS);
    if (!kind) return fail(400, "Choose a password or a PIN.");

    const [student] = await rows<{ userId: string | null; status: string }>(
      db,
      sql`select user_id as "userId", status from students where id = ${studentId} and school_id = ${actor.schoolId}`,
    );
    if (!student) return notFound("That student");
    if (student.status !== "active") return fail(400, "Only active students can be given a login.");

    const email = studentLoginEmail(studentId);
    const created = student.userId ? null : await auth.createUser(email);
    const secret = generateSecret(kind);
    const secretHash = await hashSecret(secret);

    let outcome: Result<IssuedCredential & { userId: string }>;
    try {
      outcome = await db.transaction(async (tx): Promise<Result<IssuedCredential & { userId: string }>> => {
        const [s] = await rows<{ userId: string | null; admissionNo: string; name: string }>(
          tx,
          sql`select user_id as "userId", admission_no as "admissionNo", first_name || ' ' || last_name as name
                from students where id = ${studentId} and school_id = ${actor.schoolId} for update`,
        );
        if (!s) return notFound("That student");
        let userId = s.userId;
        if (!userId) {
          // Someone unlinked the login between the first read and this one.
          if (!created) return fail(409, "This student's record changed meanwhile. Please try again.");
          userId = created;
          await tx.execute(sql`insert into users (id, email, name) values (${userId}, ${email}, ${s.name})`);
          await tx.execute(sql`insert into memberships (school_id, user_id, role) values (${actor.schoolId}, ${userId}, 'student')`);
          await tx.execute(sql`update students set user_id = ${userId} where id = ${studentId}`);
        } else {
          const [m] = await rows<{ status: string }>(
            tx,
            sql`select status from memberships where user_id = ${userId} and school_id = ${actor.schoolId} and role = 'student'`,
          );
          if (!m) return fail(409, "This student is linked to an account that isn't a student login here. Ask the school admin.");
          if (m.status !== "active") return fail(409, "This student's login is suspended. Ask the school admin to restore it first.");
        }

        const [previous] = await rows<{ kind: string }>(tx, sql`select kind from student_credentials where student_id = ${studentId} for update`);
        await tx.execute(sql`
          insert into student_credentials (student_id, kind, secret_hash, must_change, failed_attempts, locked_until, updated_at)
          values (${studentId}, ${kind}, ${secretHash}, true, 0, null, now())
          on conflict (student_id) do update
            set kind = excluded.kind, secret_hash = excluded.secret_hash, must_change = true,
                failed_attempts = 0, locked_until = null, updated_at = now()`);
        await tx.insert(auditLog).values(
          audit(actor.schoolId, actor, previous ? "credential.reset" : "credential.issued", studentId, {
            admissionNo: s.admissionNo,
            student: s.name,
            kind,
            ...(previous && previous.kind !== kind ? { previousKind: previous.kind } : {}),
          }),
        );
        return ok({ studentId, admissionNo: s.admissionNo, name: s.name, kind, secret, reset: Boolean(previous), userId });
      });
    } catch (err) {
      if (created) await auth.deleteUser(created).catch((e) => console.error("issueCredential: orphaned auth user", created, e));
      throw err;
    }
    if (created && (!outcome.ok || outcome.data.userId !== created)) {
      await auth.deleteUser(created).catch((e) => console.error("issueCredential: orphaned auth user", created, e));
    }
    if (!outcome.ok) return outcome;
    const issued: IssuedCredential & { userId?: string } = { ...outcome.data };
    delete issued.userId;
    return ok(issued);
  });
}

// ---------------------------------------------------------------- unlock

/** Body: { studentId }. Clears wrong guesses and any lock; the secret stays the same. */
export function unlockCredential(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<{ studentId: string }>> {
  return run(async () => {
    const studentId = readUuid(asBody(input), "studentId", { required: true })!;
    return db.transaction(async (tx) => {
      const [s] = await rows<{ admissionNo: string; name: string; locked: boolean; failedAttempts: number }>(
        tx,
        sql`select s.admission_no as "admissionNo", s.first_name || ' ' || s.last_name as name,
                   coalesce(sc.locked_until > now(), false) as locked, sc.failed_attempts as "failedAttempts"
              from students s join student_credentials sc on sc.student_id = s.id
             where s.id = ${studentId} and s.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}
             for update of sc`,
      );
      if (!s) return notFound("That student's login");
      await tx.execute(sql`update student_credentials set failed_attempts = 0, locked_until = null where student_id = ${studentId}`);
      await tx.insert(auditLog).values(
        audit(actor.schoolId, actor, "credential.unlocked", studentId, {
          admissionNo: s.admissionNo,
          student: s.name,
          wasLocked: s.locked,
          failedAttempts: s.failedAttempts,
        }),
      );
      return ok({ studentId });
    });
  });
}

// ---------------------------------------------------------------- checking a secret

type Locked = {
  studentId: string;
  schoolId: string;
  admissionNo: string;
  kind: SecretKind;
  secretHash: string;
  failedAttempts: number;
  lockedUntil: string | null;
  locked: boolean;
  minutesLeft: number | null;
};

/**
 * Check a secret against a credential row already locked FOR UPDATE, and
 * count a wrong one. Returns null when it matches.
 */
async function check(tx: Db, row: Locked, secret: string, wrong: string): Promise<Result<never> | null> {
  if (row.locked) return fail(423, lockedMessage(row.minutesLeft ?? LOCK_MINUTES));
  if (await verifySecret(secret, row.secretHash)) return null;

  // A lock that has run out starts the count again.
  const attempts = (row.lockedUntil ? 0 : row.failedAttempts) + 1;
  const lockNow = attempts >= MAX_ATTEMPTS;
  await tx.execute(sql`
    update student_credentials
       set failed_attempts = ${attempts},
           locked_until = ${lockNow ? sql.raw(`now() + interval '${LOCK_MINUTES} minutes'`) : sql`null`}
     where student_id = ${row.studentId}`);
  if (!lockNow) return fail(401, wrong);
  await tx.insert(auditLog).values(
    audit(row.schoolId, null, "credential.locked", row.studentId, { admissionNo: row.admissionNo, failedAttempts: attempts }),
  );
  return fail(423, lockedMessage(LOCK_MINUTES));
}

const LOCKED_COLUMNS = sql`
  s.id as "studentId", s.school_id as "schoolId", s.admission_no as "admissionNo",
  sc.kind, sc.secret_hash as "secretHash", sc.failed_attempts as "failedAttempts",
  sc.locked_until as "lockedUntil", coalesce(sc.locked_until > now(), false) as locked,
  ceil(extract(epoch from sc.locked_until - now()) / 60)::int as "minutesLeft"`;

export type StudentSignIn = { userId: string; email: string; schoolSlug: string; mustChange: boolean };

/**
 * Body: { school (slug), admissionNo, secret }. The account check before
 * the sign-in route opens a session. Unknown admission numbers and wrong
 * secrets get the same answer; a locked login says so (423).
 */
export function studentSignIn(db: Db, input: unknown): Promise<Result<StudentSignIn>> {
  return run(async () => {
    const body = asBody(input);
    const slug = readText(body, "school", { required: true, max: 64 })!.toLowerCase();
    const admissionNo = readText(body, "admissionNo", { required: true, max: 64 })!;
    const secret = body.secret;
    if (typeof secret !== "string" || secret.length === 0 || secret.length > 200) return fail(400, "Enter your password or PIN.");

    return db.transaction(async (tx): Promise<Result<StudentSignIn>> => {
      const [row] = await rows<Locked & { userId: string; email: string; studentStatus: string; membershipStatus: string | null }>(
        tx,
        sql`select ${LOCKED_COLUMNS}, u.id as "userId", u.email, s.status as "studentStatus", m.status as "membershipStatus"
              from schools sch
              join students s on s.school_id = sch.id and lower(s.admission_no) = lower(${admissionNo})
              join student_credentials sc on sc.student_id = s.id
              join users u on u.id = s.user_id
              left join memberships m on m.user_id = u.id and m.school_id = sch.id and m.role = 'student'
             where sch.slug = ${slug} and sch.status = 'active'
             for update of sc`,
      );
      if (!row) return fail(401, WRONG);
      const refused = await check(tx, row, secret, WRONG);
      if (refused) return refused;
      // Only someone who knows the secret learns that the login is inactive.
      if (row.studentStatus !== "active" || row.membershipStatus !== "active") {
        return fail(403, "This login isn't active any more. Please speak to the school office.");
      }
      const [{ mustChange }] = await rows<{ mustChange: boolean }>(
        tx,
        sql`update student_credentials set failed_attempts = 0, locked_until = null
             where student_id = ${row.studentId} returning must_change as "mustChange"`,
      );
      return ok({ userId: row.userId, email: row.email, schoolSlug: slug, mustChange });
    });
  });
}

/**
 * Body: { current, next }. A signed-in student changes their own password
 * or PIN (required after one is issued). Wrong guesses count here too.
 */
export function changeOwnSecret(db: Db, actor: Actor, input: unknown): Promise<Result<{ kind: SecretKind }>> {
  return run(async () => {
    const body = asBody(input);
    const current = body.current;
    const next = body.next;
    if (typeof current !== "string" || current.length === 0 || current.length > 200) {
      return fail(400, "Enter the password or PIN you have now.");
    }
    if (typeof next !== "string") return fail(400, "Choose a new password or PIN.");

    return db.transaction(async (tx): Promise<Result<{ kind: SecretKind }>> => {
      const [row] = await rows<Locked & { name: string }>(
        tx,
        sql`select ${LOCKED_COLUMNS}, s.first_name || ' ' || s.last_name as name
              from students s join student_credentials sc on sc.student_id = s.id
             where s.user_id = ${actor.userId} and s.school_id = ${actor.schoolId}
             for update of sc`,
      );
      if (!row) return notFound("Your student login");
      const what = row.kind === "pin" ? "PIN" : "password";
      const refused = await check(tx, row, current, `Your current ${what} isn't right.`);
      if (refused) return refused;

      const problem = secretProblem(row.kind, next, row.admissionNo);
      if (problem) return fail(400, problem);
      if (next === current) return fail(400, `Choose a new ${what}, different from the one you have now.`);

      await tx.execute(sql`
        update student_credentials
           set secret_hash = ${await hashSecret(next)}, must_change = false, failed_attempts = 0,
               locked_until = null, updated_at = now()
         where student_id = ${row.studentId}`);
      await tx.insert(auditLog).values(
        audit(row.schoolId, actor, "credential.changed", row.studentId, { admissionNo: row.admissionNo, student: row.name, kind: row.kind }),
      );
      return ok({ kind: row.kind });
    });
  });
}
