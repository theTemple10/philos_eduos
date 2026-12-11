/**
 * Private messages (M2 step 2b, #15), within one school.
 *
 * Who can message whom: staff (admin, registrar, bursar, teachers, staff)
 * may message any active member of their school; parents and students may
 * message staff only. Parents can't message other parents and students
 * can't message each other or other families.
 */
import { sql } from "drizzle-orm";
import { STAFF_ROLES, type SchoolRole } from "../auth/permissions.ts";
import { asBody, fail, notFound, ok, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type Contact = { userId: string; name: string | null; email: string; role: string };
export type MessageView = {
  id: string;
  senderId: string;
  senderName: string | null;
  recipientId: string;
  recipientName: string | null;
  body: string;
  readAt: string | null;
  createdAt: string;
  /** Sent by the caller? */
  mine: boolean;
};

const staffRoles = () => sql.join(STAFF_ROLES.map((r) => sql`${r}`), sql`, `);
const isStaff = (role: SchoolRole) => (STAFF_ROLES as readonly string[]).includes(role);

/** The people the caller may message. */
export async function listContacts(db: Db, actor: Actor, role: SchoolRole): Promise<Contact[]> {
  return rows<Contact>(
    db,
    sql`select u.id as "userId", u.name, u.email, m.role
          from memberships m join users u on u.id = m.user_id
         where m.school_id = ${actor.schoolId} and m.status = 'active' and u.id <> ${actor.userId}
           ${isStaff(role) ? sql`` : sql`and m.role in (${staffRoles()})`}
         order by coalesce(u.name, u.email)`,
  );
}

async function mayMessage(db: Db, actor: Actor, role: SchoolRole, recipientId: string): Promise<boolean> {
  const found = await rows(
    db,
    sql`select 1 from memberships m
         where m.user_id = ${recipientId} and m.school_id = ${actor.schoolId} and m.status = 'active'
           ${isStaff(role) ? sql`` : sql`and m.role in (${staffRoles()})`}`,
  );
  return found.length > 0;
}

export async function listMessages(db: Db, actor: Actor): Promise<MessageView[]> {
  return rows<MessageView>(
    db,
    sql`select msg.id, msg.sender_id as "senderId", coalesce(su.name, su.email) as "senderName",
               msg.recipient_id as "recipientId", coalesce(ru.name, ru.email) as "recipientName",
               msg.body, msg.read_at as "readAt", msg.created_at as "createdAt",
               msg.sender_id = ${actor.userId} as mine
          from messages msg
          join users su on su.id = msg.sender_id
          join users ru on ru.id = msg.recipient_id
         where msg.school_id = ${actor.schoolId}
           and (msg.sender_id = ${actor.userId} or msg.recipient_id = ${actor.userId})
         order by msg.created_at desc
         limit 500`,
  );
}

export async function unreadCount(db: Db, actor: Actor): Promise<{ count: number }> {
  const [r] = await rows<{ count: number }>(
    db,
    sql`select count(*)::int as count from messages
         where school_id = ${actor.schoolId} and recipient_id = ${actor.userId} and read_at is null`,
  );
  return r;
}

/** Body: { recipientId, body } */
export function sendMessage(db: Db, actor: Actor, role: SchoolRole, input: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const data = asBody(input);
    const recipientId = readUuid(data, "recipientId", { required: true })!;
    const body = readText(data, "body", { required: true, max: 5000 })!;
    if (recipientId === actor.userId) return fail(400, "You can't message yourself.");
    if (!(await mayMessage(db, actor, role, recipientId))) return notFound("That recipient");
    const [created] = await rows<{ id: string }>(
      db,
      sql`insert into messages (school_id, sender_id, recipient_id, body)
          values (${actor.schoolId}, ${actor.userId}, ${recipientId}, ${body}) returning id`,
    );
    return ok(created);
  });
}

/** Body: { id }. Only the recipient can mark a message read. */
export function markRead(db: Db, actor: Actor, input: unknown): Promise<Result<{ id: string; readAt: string }>> {
  return run(async () => {
    const id = readUuid(asBody(input), "id", { required: true })!;
    const [updated] = await rows<{ id: string; readAt: string }>(
      db,
      sql`update messages set read_at = coalesce(read_at, now())
           where id = ${id} and school_id = ${actor.schoolId} and recipient_id = ${actor.userId}
          returning id, read_at as "readAt"`,
    );
    return updated ? ok(updated) : notFound("That message");
  });
}
