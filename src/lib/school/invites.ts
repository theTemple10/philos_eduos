/**
 * Invite-only onboarding (M2 step 3, #15; atomic invites, #5).
 *
 * Nobody gets an account by signing in. An invite names an email, a school
 * and a role:
 * - the platform super-admin invites a school's first school admin;
 * - `staff:manage` (school admin) invites school admins, registrars,
 *   bursars, teachers and staff;
 * - `guardians:manage` (school admin, registrar) invites parents, already
 *   linked to their children.
 * Students never get invites: they get credentials (step 6).
 *
 * The invite code is shown once to the inviter (until SMTP, #14, they pass
 * it on themselves) and only its SHA-256 is stored. Accepting runs in one
 * transaction: the account, membership and parent links appear together,
 * or not at all, and a code works once.
 */
import { createHash, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { auditLog, inviteStudents, invites } from "../db/v2/schema.ts";
import { STAFF_ROLES, scopeFor, type SchoolRole } from "../auth/permissions.ts";
import { Invalid, asBody, fail, isUuid, notFound, ok, readOneOf, readText, readUuid, rows, run, type Db, type Result } from "./common.ts";

export const INVITE_ROLES = ["school_admin", "registrar", "bursar", "teacher", "staff", "parent"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

/** How long an invite stays usable. */
export const INVITE_DAYS = 7;

/** No 0/O, 1/I/L: codes are read out and typed by hand. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;

/** A fresh invite code, about 50 bits. */
export function newInviteCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Codes are compared without case, spaces or dashes ("abcd-efgh-jk" works). */
export function normaliseCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashCode(code: string): string {
  return createHash("sha256").update(normaliseCode(code)).digest("hex");
}

/** The roles a school member may invite, from their permissions. */
export function invitableRoles(role: SchoolRole): InviteRole[] {
  const roles: InviteRole[] = [];
  if (scopeFor(role, "staff:manage") === "school") roles.push(...(STAFF_ROLES as InviteRole[]));
  if (scopeFor(role, "guardians:manage") === "school") roles.push("parent");
  return roles;
}

/** The platform console invites a school's admins only. */
export const PLATFORM_INVITABLE: readonly InviteRole[] = ["school_admin"];

/**
 * Who is inviting. `schoolId` null means the platform console, which names
 * the school in the request; a school member always invites into their own.
 */
export type Inviter = {
  userId: string;
  email?: string;
  schoolId: string | null;
  canInvite: readonly InviteRole[];
};

export type InviteView = {
  id: string;
  email: string;
  role: InviteRole;
  status: "pending" | "used" | "expired";
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  invitedBy: string | null;
  /** Parent invites: the children they will be linked to. */
  students: { id: string; name: string }[];
};

export type NewInvite = {
  id: string;
  email: string;
  role: InviteRole;
  schoolName: string;
  schoolSlug: string;
  expiresAt: string;
  /** Shown once. Only its hash is stored. */
  code: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readEmail(body: Record<string, unknown>): string {
  const email = readText(body, "email", { required: true, max: 254 })!.toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Invalid("Enter a valid email address.");
  return email;
}

function readStudentIds(body: Record<string, unknown>): string[] {
  const raw = body.studentIds;
  if (!Array.isArray(raw) || raw.length === 0) throw new Invalid("A parent invite needs at least one child (studentIds).");
  if (raw.length > 20) throw new Invalid("A parent invite can link at most 20 children.");
  if (!raw.every(isUuid)) throw new Invalid("studentIds must be valid ids.");
  return [...new Set(raw as string[])];
}

/**
 * Body: { email, role, studentIds? (parents), schoolId? (platform only) }.
 * A new invite for the same email in the same school replaces any unused
 * one, so "resend" is just inviting again.
 */
export async function createInvite(db: Db, inviter: Inviter, input: unknown, now = new Date()): Promise<Result<NewInvite>> {
  return run(async () => {
    const body = asBody(input);
    const email = readEmail(body);
    const role = readOneOf(body, "role", INVITE_ROLES);
    if (!role) throw new Invalid("role is required.");
    if (!inviter.canInvite.includes(role)) return fail(403, "You can't invite someone with that role.");
    const schoolId = inviter.schoolId ?? readUuid(body, "schoolId", { required: true })!;
    const studentIds = role === "parent" ? readStudentIds(body) : [];

    const [school] = await rows<{ name: string; slug: string; status: string }>(db, sql`select name, slug, status from schools where id = ${schoolId}`);
    if (!school) return notFound("That school");
    if (school.status !== "active") return fail(409, "That school is suspended.");

    if (studentIds.length > 0) {
      const found = await rows(db, sql`select 1 from students where school_id = ${schoolId} and id in ${studentIds}`);
      if (found.length !== studentIds.length) return notFound("One of those students");
    }

    // Someone can hold one active role at a time; say so now rather than at sign-in.
    const [active] = await rows<{ schoolId: string; role: string }>(db, sql`
      select m.school_id as "schoolId", m.role from memberships m join users u on u.id = m.user_id
       where lower(u.email) = ${email} and m.status = 'active'`);
    if (active && !(active.schoolId === schoolId && active.role === role)) {
      return fail(409, active.schoolId === schoolId
        ? `That person already has a role in this school (${active.role.replace("_", " ")}).`
        : "That person already belongs to another school on Philos EduOS.");
    }
    if (active && role !== "parent") return fail(409, "That person already has this role in your school.");

    const code = newInviteCode();
    const expiresAt = new Date(now.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    const id = await db.transaction(async (tx) => {
      await tx.execute(sql`delete from invites where school_id = ${schoolId} and lower(email) = ${email} and used_at is null`);
      const [row] = await tx
        .insert(invites)
        .values({ schoolId, email, role, codeHash: hashCode(code), createdBy: inviter.userId, expiresAt })
        .returning({ id: invites.id });
      if (studentIds.length > 0) {
        await tx.insert(inviteStudents).values(studentIds.map((studentId) => ({ inviteId: row.id, studentId })));
      }
      await tx.insert(auditLog).values({
        schoolId, actorId: inviter.userId, actorEmail: inviter.email ?? null,
        action: "invites.created", targetType: "invite", targetId: row.id, details: { email, role, studentIds },
      });
      return row.id;
    });
    return ok({ id, email, role, schoolName: school.name, schoolSlug: school.slug, expiresAt: expiresAt.toISOString(), code });
  });
}

/** The school's invites for the roles the caller may issue, newest first. */
export async function listInvites(db: Db, schoolId: string, canInvite: readonly InviteRole[]): Promise<InviteView[]> {
  if (canInvite.length === 0) return [];
  return rows<InviteView>(db, sql`
    select i.id, i.email, i.role,
           case when i.used_at is not null then 'used' when i.expires_at < now() then 'expired' else 'pending' end as status,
           i.expires_at as "expiresAt", i.used_at as "usedAt", i.created_at as "createdAt",
           coalesce(u.name, u.email) as "invitedBy",
           coalesce((select json_agg(json_build_object('id', st.id, 'name', st.first_name || ' ' || st.last_name)
                                     order by st.last_name, st.first_name)
                       from invite_students x join students st on st.id = x.student_id
                      where x.invite_id = i.id), '[]'::json) as students
      from invites i left join users u on u.id = i.created_by
     where i.school_id = ${schoolId} and i.role in ${[...canInvite]}
     order by i.created_at desc`);
}

/** Withdraw an unused invite; its code stops working. */
export async function revokeInvite(db: Db, inviter: Inviter, id: string | null, schoolId = inviter.schoolId): Promise<Result<{ id: string }>> {
  return run(async () => {
    const inviteId = readUuid({ id }, "id", { required: true })!;
    if (!schoolId || inviter.canInvite.length === 0) return notFound("That invite");
    const revoked = await db.transaction(async (tx) => {
      const [row] = await rows<{ email: string; role: string }>(tx, sql`
        delete from invites where id = ${inviteId} and school_id = ${schoolId} and used_at is null
           and role in ${[...inviter.canInvite]}
        returning email, role`);
      if (!row) return false;
      await tx.insert(auditLog).values({
        schoolId, actorId: inviter.userId, actorEmail: inviter.email ?? null,
        action: "invites.revoked", targetType: "invite", targetId: inviteId, details: row,
      });
      return true;
    });
    return revoked ? ok({ id: inviteId }) : notFound("An unused invite with that id");
  });
}

// ---------------------------------------------------------------- redeeming

/** Why a code can't be used. "invalid" also covers a code for a different email. */
export type InviteProblem = "invalid" | "used" | "expired" | "suspended" | "taken";

type InviteRow = {
  id: string;
  schoolId: string;
  email: string;
  role: InviteRole;
  expiresAt: Date | string;
  usedAt: Date | string | null;
  usedBy: string | null;
  schoolName: string;
  schoolSlug: string;
  schoolStatus: string;
};

const INVITE_ROW = sql`
  select i.id, i.school_id as "schoolId", i.email, i.role, i.expires_at as "expiresAt",
         i.used_at as "usedAt", i.used_by as "usedBy",
         s.name as "schoolName", s.slug as "schoolSlug", s.status as "schoolStatus"
    from invites i join schools s on s.id = i.school_id`;

function problemWith(invite: InviteRow | undefined, email: string, now: Date): InviteProblem | null {
  if (!invite || invite.email.toLowerCase() !== email.trim().toLowerCase()) return "invalid";
  if (invite.usedAt) return "used";
  if (new Date(invite.expiresAt).getTime() < now.getTime()) return "expired";
  if (invite.schoolStatus !== "active") return "suspended";
  return null;
}

/**
 * Public pre-check for the join page: does this code belong to this email
 * and is it still usable? Reveals the school and role only to someone who
 * holds both.
 */
export async function checkInvite(
  db: Db,
  code: string,
  email: string,
  now = new Date(),
): Promise<{ ok: true; schoolName: string; schoolSlug: string; role: InviteRole } | { ok: false; problem: InviteProblem }> {
  if (!normaliseCode(code) || !email) return { ok: false, problem: "invalid" };
  const [invite] = await rows<InviteRow>(db, sql`${INVITE_ROW} where i.code_hash = ${hashCode(code)}`);
  const problem = problemWith(invite, email, now);
  return problem ? { ok: false, problem } : { ok: true, schoolName: invite!.schoolName, schoolSlug: invite!.schoolSlug, role: invite!.role };
}

/**
 * Accept an invite for a signed-in Supabase user, all or nothing: the app
 * account, the membership (reactivated if they held this role before) and
 * a parent's links to their children, then the invite is marked used.
 * Accepting the same invite again as the same person is a no-op.
 */
export async function acceptInvite(
  db: Db,
  authUser: { id: string; email?: string | null },
  code: string,
  now = new Date(),
): Promise<{ ok: true; schoolSlug: string; role: InviteRole } | { ok: false; problem: InviteProblem }> {
  const email = authUser.email?.trim().toLowerCase() ?? "";
  return db.transaction(async (tx) => {
    const [invite] = await rows<InviteRow>(tx, sql`${INVITE_ROW} where i.code_hash = ${hashCode(code)} for update of i`);
    if (invite?.usedBy === authUser.id) return { ok: true as const, schoolSlug: invite.schoolSlug, role: invite.role };
    const problem = problemWith(invite, email, now);
    if (problem) return { ok: false as const, problem };
    const inv = invite!;

    // Checked before anything is written, so a refusal leaves no trace.
    const [other] = await rows(tx, sql`select 1 from memberships where user_id = ${authUser.id} and status = 'active'
                                         and not (school_id = ${inv.schoolId} and role = ${inv.role})`);
    if (other) return { ok: false as const, problem: "taken" as const };

    await tx.execute(sql`insert into users (id, email, email_verified_at) values (${authUser.id}, ${email}, now())
                         on conflict (id) do update set email_verified_at = coalesce(users.email_verified_at, now())`);

    await tx.execute(sql`insert into memberships (school_id, user_id, role) values (${inv.schoolId}, ${authUser.id}, ${inv.role})
                         on conflict (user_id, school_id, role) do update set status = 'active'`);
    await tx.execute(sql`insert into guardians (school_id, parent_user_id, student_id)
                         select ${inv.schoolId}, ${authUser.id}, x.student_id from invite_students x where x.invite_id = ${inv.id}
                         on conflict do nothing`);
    await tx.execute(sql`update invites set used_at = now(), used_by = ${authUser.id} where id = ${inv.id}`);
    await tx.insert(auditLog).values({
      schoolId: inv.schoolId, actorId: authUser.id, actorEmail: email,
      action: "invites.accepted", targetType: "invite", targetId: inv.id, details: { role: inv.role },
    });
    return { ok: true as const, schoolSlug: inv.schoolSlug, role: inv.role };
  });
}
