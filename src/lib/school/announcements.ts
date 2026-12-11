/**
 * Announcements (M2 step 2b, #15). School-wide ones carry an audience (all,
 * staff, parents, students); a teacher's go to one class they teach
 * (migration 0004). `announcements:write` at school scope may post either;
 * at assigned scope (teachers) only class announcements for their classes.
 *
 * Who sees what:
 * - audience: staff roles see "all" and "staff", parents "all" and "parents",
 *   students "all" and "students"; the school admin sees everything;
 * - class announcements: the admin, the class's teachers and form teacher,
 *   parents of children in it this session, and its students.
 */
import { sql, type SQL } from "drizzle-orm";
import type { SchoolRole, Scope } from "../auth/permissions.ts";
import { asBody, fail, notFound, ok, readOneOf, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export const AUDIENCES = ["all", "staff", "parents", "students"] as const;

export type AnnouncementView = {
  id: string;
  title: string;
  body: string;
  audience: string;
  classId: string | null;
  className: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
};

function audiencesFor(role: SchoolRole): readonly string[] {
  if (role === "school_admin") return AUDIENCES;
  if (role === "parent") return ["all", "parents"];
  if (role === "student") return ["all", "students"];
  return ["all", "staff"];
}

/** SQL: may this role reach this class announcement? Alias `an`. */
function classVisibility(actor: Actor, role: SchoolRole): SQL {
  const current = sql`join academic_sessions a on a.id = e.session_id and a.is_current`;
  switch (role) {
    case "school_admin":
      return sql`true`;
    case "teacher":
      return sql`(an.class_id in (select class_id from teaching_assignments where teacher_id = ${actor.membershipId})
                  or an.class_id in (select id from classes where form_teacher_id = ${actor.membershipId}))`;
    case "parent":
      return sql`an.class_id in (select e.class_id from enrollments e ${current}
                                   join guardians g on g.student_id = e.student_id where g.parent_user_id = ${actor.userId})`;
    case "student":
      return sql`an.class_id in (select e.class_id from enrollments e ${current}
                                   join students st on st.id = e.student_id where st.user_id = ${actor.userId})`;
    default:
      return sql`false`;
  }
}

const SELECT = sql`
  select an.id, an.title, an.body, an.audience, an.class_id as "classId", c.name as "className",
         an.author_id as "authorId", coalesce(u.name, u.email) as "authorName", an.created_at as "createdAt"
    from announcements an
    left join classes c on c.id = an.class_id
    left join users u on u.id = an.author_id`;

export async function listAnnouncements(db: Db, actor: Actor, role: SchoolRole): Promise<AnnouncementView[]> {
  const audiences = sql.join(audiencesFor(role).map((a) => sql`${a}`), sql`, `);
  return rows<AnnouncementView>(
    db,
    sql`${SELECT}
        where an.school_id = ${actor.schoolId} and an.audience in (${audiences})
          and (an.class_id is null or ${classVisibility(actor, role)})
        order by an.created_at desc
        limit 200`,
  );
}

async function teachesClass(db: Db, actor: Actor, classId: string): Promise<boolean> {
  const found = await rows(
    db,
    sql`select 1 from classes c where c.id = ${classId} and c.school_id = ${actor.schoolId}
         and (c.form_teacher_id = ${actor.membershipId}
              or exists (select 1 from teaching_assignments ta where ta.class_id = c.id and ta.teacher_id = ${actor.membershipId}))`,
  );
  return found.length > 0;
}

/** Body: { title, body, audience?, classId? } */
export function postAnnouncement(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<AnnouncementView>> {
  return run(async () => {
    const data = asBody(input);
    const title = readText(data, "title", { required: true, max: 200 })!;
    const body = readText(data, "body", { required: true, max: 5000 })!;
    const audience = readOneOf(data, "audience", AUDIENCES) ?? "all";
    const classId = readUuid(data, "classId", { nullable: true }) ?? null;

    if (scope === "assigned") {
      if (!classId) return fail(400, "Teachers post to one of their classes: choose a class.");
      if (!(await teachesClass(db, actor, classId))) return notFound("That class");
    } else if (scope !== "school") {
      return notFound("That class");
    } else if (classId) {
      const found = await rows(db, sql`select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}`);
      if (found.length === 0) return notFound("That class");
    }
    if (classId && audience === "staff") return fail(400, "A class announcement goes to its parents and students, not staff.");

    const [created] = await rows<{ id: string }>(
      db,
      sql`insert into announcements (school_id, title, body, audience, class_id, author_id)
          values (${actor.schoolId}, ${title}, ${body}, ${audience}, ${classId}, ${actor.userId}) returning id`,
    );
    const [view] = await rows<AnnouncementView>(db, sql`${SELECT} where an.id = ${created.id}`);
    return ok(view);
  });
}

/** The author may delete their announcement; the school admin may delete any. */
export function deleteAnnouncement(db: Db, actor: Actor, role: SchoolRole, id: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const announcementId = readUuid({ id }, "id", { required: true })!;
    const deleted = await rows<{ id: string }>(
      db,
      sql`delete from announcements where id = ${announcementId} and school_id = ${actor.schoolId}
            ${role === "school_admin" ? sql`` : sql`and author_id = ${actor.userId}`}
          returning id`,
    );
    return deleted[0] ? ok(deleted[0]) : notFound("That announcement");
  });
}

