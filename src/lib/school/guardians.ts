/**
 * Parent links (M2 step 5, #15): `guardians:manage`, the school admin and
 * the registrar.
 *
 * A parent joins by invite, already linked to the children named on it
 * (step 3). Here the registrar sees the school's parents and their
 * children, links a parent to another child (a sibling who joined later),
 * sets the relationship, and removes a link made in error.
 *
 * A link decides whose records a parent can read, so linking and unlinking
 * are audited. Only people who are parents in this school can be linked,
 * and only to this school's students.
 */
import { and, eq, sql } from "drizzle-orm";
import { auditLog, guardians } from "../db/v2/schema.ts";
import { Invalid, asBody, notFound, ok, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type ChildLink = {
  studentId: string;
  name: string;
  admissionNo: string;
  relationship: string | null;
};

export type ParentView = {
  userId: string;
  membershipId: string;
  name: string | null;
  email: string;
  status: "active" | "suspended";
  children: ChildLink[];
};

const MESSAGES = {
  guardians_parent_user_id_student_id_pk: "That parent is already linked to that student.",
};

const PARENT_SELECT = sql`
  select u.id as "userId", m.id as "membershipId", u.name, u.email, m.status,
         coalesce((
           select json_agg(json_build_object(
                    'studentId', s.id,
                    'name', s.first_name || ' ' || s.last_name,
                    'admissionNo', s.admission_no,
                    'relationship', g.relationship)
                  order by s.last_name, s.first_name)
             from guardians g join students s on s.id = g.student_id
            where g.parent_user_id = u.id and g.school_id = m.school_id
         ), '[]'::json) as children
    from memberships m join users u on u.id = m.user_id`;

/** The school's parents (not those who have left), each with their linked children. */
export async function listParents(db: Db, actor: Actor): Promise<ParentView[]> {
  return rows<ParentView>(db, sql`${PARENT_SELECT}
    where m.school_id = ${actor.schoolId} and m.role = 'parent' and m.status <> 'left'
    order by coalesce(u.name, u.email)`);
}

async function parent(db: Db, actor: Actor, userId: string): Promise<ParentView | null> {
  const found = await rows<ParentView>(db, sql`${PARENT_SELECT}
    where m.school_id = ${actor.schoolId} and m.role = 'parent' and m.status <> 'left' and u.id = ${userId}`);
  return found[0] ?? null;
}

function readLink(input: unknown) {
  const body = asBody(input);
  return {
    body,
    parentUserId: readUuid(body, "parentUserId", { required: true })!,
    studentId: readUuid(body, "studentId", { required: true })!,
  };
}

type StudentRow = { id: string; name: string; admissionNo: string };

async function student(db: Db, actor: Actor, id: string): Promise<StudentRow | null> {
  const found = await rows<StudentRow>(db, sql`
    select id, first_name || ' ' || last_name as name, admission_no as "admissionNo"
      from students where id = ${id} and school_id = ${actor.schoolId}`);
  return found[0] ?? null;
}

function audit(actor: Actor, action: string, p: ParentView, s: StudentRow) {
  return {
    schoolId: actor.schoolId,
    actorId: actor.userId,
    actorEmail: actor.email ?? null,
    action,
    targetType: "student",
    targetId: s.id,
    details: { parentUserId: p.userId, parentEmail: p.email, student: s.name, admissionNo: s.admissionNo },
  };
}

/** Body: { parentUserId, studentId, relationship? }. Returns the parent with their children. */
export function linkGuardian(db: Db, actor: Actor, input: unknown): Promise<Result<ParentView>> {
  return run(async () => {
    const { body, parentUserId, studentId } = readLink(input);
    const relationship = readText(body, "relationship", { nullable: true, max: 40 }) ?? null;
    const p = await parent(db, actor, parentUserId);
    if (!p) return notFound("That parent");
    const s = await student(db, actor, studentId);
    if (!s) return notFound("That student");

    await db.transaction(async (tx) => {
      await tx.insert(guardians).values({ schoolId: actor.schoolId, parentUserId, studentId, relationship });
      await tx.insert(auditLog).values(audit(actor, "guardian.linked", p, s));
    });
    return ok((await parent(db, actor, parentUserId))!);
  }, MESSAGES);
}

/** Body: { parentUserId, studentId, relationship } (null clears it). */
export function updateGuardian(db: Db, actor: Actor, input: unknown): Promise<Result<ParentView>> {
  return run(async () => {
    const { body, parentUserId, studentId } = readLink(input);
    const relationship = readText(body, "relationship", { nullable: true, max: 40 });
    if (relationship === undefined) throw new Invalid("Send a relationship, or null to clear it.");
    const updated = await db
      .update(guardians)
      .set({ relationship })
      .where(and(
        eq(guardians.schoolId, actor.schoolId),
        eq(guardians.parentUserId, parentUserId),
        eq(guardians.studentId, studentId),
      ))
      .returning({ studentId: guardians.studentId });
    if (updated.length === 0) return notFound("That link");
    return ok((await parent(db, actor, parentUserId))!);
  }, MESSAGES);
}

/** Body: { parentUserId, studentId }. The parent stays a member of the school. */
export function unlinkGuardian(db: Db, actor: Actor, input: unknown): Promise<Result<ParentView>> {
  return run(async () => {
    const { parentUserId, studentId } = readLink(input);
    const p = await parent(db, actor, parentUserId);
    const s = await student(db, actor, studentId);
    if (!p || !s) return notFound("That link");

    const removed = await db.transaction(async (tx) => {
      const deleted = await tx
        .delete(guardians)
        .where(and(
          eq(guardians.schoolId, actor.schoolId),
          eq(guardians.parentUserId, parentUserId),
          eq(guardians.studentId, studentId),
        ))
        .returning({ studentId: guardians.studentId });
      if (deleted.length > 0) await tx.insert(auditLog).values(audit(actor, "guardian.unlinked", p, s));
      return deleted.length;
    });
    if (removed === 0) return notFound("That link");
    return ok((await parent(db, actor, parentUserId))!);
  });
}
