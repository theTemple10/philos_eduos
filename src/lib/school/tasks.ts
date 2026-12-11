/**
 * Staff tasks (M2 step 2b, #15). `tasks:manage` (school admin) creates,
 * assigns, edits and deletes tasks; `tasks:own` lets a staff member see the
 * tasks assigned to them and move them along (status only).
 */
import { sql } from "drizzle-orm";
import { STAFF_ROLES } from "../auth/permissions.ts";
import { asBody, fail, notFound, ok, readDate, readOneOf, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export const TASK_STATUSES = ["todo", "in_progress", "completed"] as const;

export type TaskView = {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  dueOn: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  createdAt: string;
};

const SELECT = sql`
  select tk.id, tk.title, tk.description, tk.priority, tk.status, tk.due_on as "dueOn",
         tk.assigned_to as "assignedTo", coalesce(u.name, u.email) as "assigneeName", tk.created_at as "createdAt"
    from tasks tk left join users u on u.id = tk.assigned_to`;

/** Everything in the school for managers; otherwise the caller's own tasks. */
export async function listTasks(db: Db, actor: Actor, manage: boolean): Promise<TaskView[]> {
  return rows<TaskView>(
    db,
    sql`${SELECT} where tk.school_id = ${actor.schoolId}
        ${manage ? sql`` : sql`and tk.assigned_to = ${actor.userId}`}
        order by tk.status = 'completed', tk.due_on nulls last, tk.created_at desc`,
  );
}

async function getTask(db: Db, actor: Actor, id: string): Promise<TaskView | null> {
  const [t] = await rows<TaskView>(db, sql`${SELECT} where tk.id = ${id} and tk.school_id = ${actor.schoolId}`);
  return t ?? null;
}

/** Tasks go to active staff of the same school, never to parents or students. */
async function assignable(db: Db, actor: Actor, userId: string): Promise<boolean> {
  const roles = sql.join(STAFF_ROLES.map((r) => sql`${r}`), sql`, `);
  const found = await rows(
    db,
    sql`select 1 from memberships where user_id = ${userId} and school_id = ${actor.schoolId}
         and status = 'active' and role in (${roles})`,
  );
  return found.length > 0;
}

/** Body: { title, description?, priority?, dueOn?, assignedTo? (user id) } */
export function createTask(db: Db, actor: Actor, input: unknown): Promise<Result<TaskView>> {
  return run(async () => {
    const body = asBody(input);
    const title = readText(body, "title", { required: true, max: 200 })!;
    const description = readText(body, "description", { nullable: true, max: 2000 }) ?? null;
    const priority = readOneOf(body, "priority", TASK_PRIORITIES) ?? "medium";
    const dueOn = readDate(body, "dueOn", { nullable: true }) ?? null;
    const assignedTo = readUuid(body, "assignedTo", { nullable: true }) ?? null;
    if (assignedTo && !(await assignable(db, actor, assignedTo))) {
      return fail(400, "Tasks can only be assigned to active staff in your school.");
    }
    const [created] = await rows<{ id: string }>(
      db,
      sql`insert into tasks (school_id, title, description, priority, due_on, assigned_to, created_by)
          values (${actor.schoolId}, ${title}, ${description}, ${priority}, ${dueOn}, ${assignedTo}, ${actor.userId})
          returning id`,
    );
    return ok((await getTask(db, actor, created.id))!);
  });
}

/**
 * Body: { id, ...changes }. Managers may change anything; an assignee may
 * only change the status of their own task.
 */
export function updateTask(db: Db, actor: Actor, manage: boolean, input: unknown): Promise<Result<TaskView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const current = await getTask(db, actor, id);
    if (!current || (!manage && current.assignedTo !== actor.userId)) return notFound("That task");

    const status = readOneOf(body, "status", TASK_STATUSES);
    const changes: Record<string, unknown> = {};
    if (status !== undefined) changes.status = status;
    if (manage) {
      const title = readText(body, "title", { max: 200 });
      const description = readText(body, "description", { nullable: true, max: 2000 });
      const priority = readOneOf(body, "priority", TASK_PRIORITIES);
      const dueOn = readDate(body, "dueOn", { nullable: true });
      const assignedTo = readUuid(body, "assignedTo", { nullable: true });
      if (assignedTo && !(await assignable(db, actor, assignedTo))) {
        return fail(400, "Tasks can only be assigned to active staff in your school.");
      }
      if (title !== undefined) changes.title = title;
      if (description !== undefined) changes.description = description;
      if (priority !== undefined) changes.priority = priority;
      if (dueOn !== undefined) changes.due_on = dueOn;
      if (assignedTo !== undefined) changes.assigned_to = assignedTo;
    } else if (Object.keys(body).some((k) => !["id", "status"].includes(k))) {
      return fail(400, "You can only change the status of a task assigned to you.");
    }
    if (Object.keys(changes).length === 0) return fail(400, "Nothing to update.");

    const sets = sql.join(
      Object.entries(changes).map(([col, value]) => sql`${sql.identifier(col)} = ${value}`),
      sql`, `,
    );
    await db.execute(sql`update tasks set ${sets} where id = ${id} and school_id = ${actor.schoolId}`);
    return ok((await getTask(db, actor, id))!);
  });
}

export function deleteTask(db: Db, actor: Actor, id: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const taskId = readUuid({ id }, "id", { required: true })!;
    const deleted = await rows<{ id: string }>(
      db, sql`delete from tasks where id = ${taskId} and school_id = ${actor.schoolId} returning id`);
    return deleted[0] ? ok(deleted[0]) : notFound("That task");
  });
}
