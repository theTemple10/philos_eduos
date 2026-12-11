/**
 * Staff appointments (M2 step 4, #15): `staff:manage`, the school admin.
 *
 * People join by invite (step 3). Here the school admin sees their staff
 * (school admins, registrars, bursars, teachers, staff) and can change a
 * role, suspend, reactivate or remove someone. Parents and students are
 * not staff: parents are linked by the registrar, students get credentials.
 *
 * - Nobody changes their own role or status, so a school always keeps the
 *   admin who is acting (and so at least one).
 * - Leaving the teacher role, or the school, clears that person's teaching
 *   assignments and form classes. Suspending keeps them for their return.
 * - Every change is audited.
 */
import { sql } from "drizzle-orm";
import { auditLog } from "../db/v2/schema.ts";
import { STAFF_ROLES } from "../auth/permissions.ts";
import { Invalid, asBody, fail, notFound, ok, readOneOf, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export const STAFF_STATUSES = ["active", "suspended", "left"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];
type StaffStatus = (typeof STAFF_STATUSES)[number];

export type StaffView = {
  /** The membership id. */
  id: string;
  userId: string;
  name: string | null;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  since: string;
  /** Teaching assignments and form classes, for teachers. */
  assignments: number;
  formClasses: number;
};

const STAFF_SELECT = sql`
  select m.id, u.id as "userId", u.name, u.email, m.role, m.status, m.created_at as since,
         (select count(*)::int from teaching_assignments ta where ta.teacher_id = m.id) as assignments,
         (select count(*)::int from classes c where c.form_teacher_id = m.id) as "formClasses"
    from memberships m join users u on u.id = m.user_id`;

/** Current and suspended staff; `includeLeft` adds people who have left. */
export async function listStaff(db: Db, actor: Actor, { includeLeft = false } = {}): Promise<StaffView[]> {
  return rows<StaffView>(db, sql`${STAFF_SELECT}
    where m.school_id = ${actor.schoolId} and m.role in ${[...STAFF_ROLES]}
      ${includeLeft ? sql`` : sql`and m.status <> 'left'`}
    order by case m.status when 'active' then 0 when 'suspended' then 1 else 2 end,
             case m.role when 'school_admin' then 0 when 'registrar' then 1 when 'bursar' then 2 when 'teacher' then 3 else 4 end,
             coalesce(u.name, u.email)`);
}

/**
 * Body: { id, role?, status? }. One or both. Returns the updated record.
 * Reactivating someone now active at another school is refused (one
 * active school per person).
 */
export async function updateStaff(db: Db, actor: Actor, input: unknown): Promise<Result<StaffView>> {
  return run(
    async () => {
      const body = asBody(input);
      const id = readUuid(body, "id", { required: true })!;
      const role = readOneOf(body, "role", STAFF_ROLES as readonly StaffRole[]);
      const status = readOneOf(body, "status", STAFF_STATUSES);
      if (!role && !status) throw new Invalid("Send a new role or status.");
      if (id === actor.membershipId) return fail(400, "You can't change your own role or status. Ask another school admin.");

      const [current] = await rows<StaffView>(db, sql`${STAFF_SELECT}
        where m.id = ${id} and m.school_id = ${actor.schoolId} and m.role in ${[...STAFF_ROLES]}`);
      if (!current) return notFound("That staff member");
      if (current.status === "left" && role && !status) {
        return fail(409, "This person has left. Reactivate them first, or send a new invite.");
      }

      const newRole = role ?? current.role;
      const newStatus = status ?? current.status;
      if (newRole === current.role && newStatus === current.status) return ok(current);

      await db.transaction(async (tx) => {
        if (newRole !== current.role) {
          // An old record of theirs with the new role (e.g. a teacher who was
          // once a bursar) is history only; the audit log keeps the record.
          await tx.execute(sql`delete from memberships where user_id = ${current.userId} and school_id = ${actor.schoolId}
                                 and role = ${newRole} and status = 'left' and id <> ${id}`);
          await tx.execute(sql`update memberships set role = ${newRole} where id = ${id}`);
        }
        if (newStatus !== current.status) {
          await tx.execute(sql`update memberships set status = ${newStatus} where id = ${id}`);
        }
        const leftTeaching = (current.role === "teacher" && newRole !== "teacher") || newStatus === "left";
        let cleared = { assignments: 0, formClasses: 0 };
        if (leftTeaching) {
          const a = await rows(tx, sql`delete from teaching_assignments where teacher_id = ${id} returning id`);
          const f = await rows(tx, sql`update classes set form_teacher_id = null where form_teacher_id = ${id} returning id`);
          cleared = { assignments: a.length, formClasses: f.length };
        }
        await tx.insert(auditLog).values({
          schoolId: actor.schoolId,
          actorId: actor.userId,
          actorEmail: actor.email ?? null,
          action: newStatus === "left" ? "staff.removed" : newRole !== current.role ? "staff.role_changed" : `staff.${newStatus === "active" ? "reactivated" : "suspended"}`,
          targetType: "membership",
          targetId: id,
          details: {
            userId: current.userId,
            from: { role: current.role, status: current.status },
            to: { role: newRole, status: newStatus },
            ...(leftTeaching ? { cleared } : {}),
          },
        });
      });

      const [updated] = await rows<StaffView>(db, sql`${STAFF_SELECT} where m.id = ${id}`);
      return ok(updated);
    },
    {
      memberships_one_active_uq: "This person is now active at another school, so they can't be reactivated here.",
      memberships_user_school_role_uq: "This person has a suspended record with that role. Reactivate or remove that one instead.",
    },
  );
}
