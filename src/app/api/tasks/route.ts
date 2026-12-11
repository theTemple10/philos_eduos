import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requireAnyPermission, requirePermission } from "@/lib/auth/context";
import { scopeFor } from "@/lib/auth/permissions";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createTask, deleteTask, listTasks, updateTask } from "@/lib/school/tasks";

/** Managers see every task in the school; other staff see their own. */
export async function GET() {
  try {
    const auth = await requireAnyPermission(["tasks:manage", "tasks:own"]);
    if (!auth.ok) return auth.response;
    const manage = scopeFor(auth.ctx.role, "tasks:manage") !== null;
    return NextResponse.json(await listTasks(db, actorOf(auth.ctx), manage));
  } catch (err) {
    return serverError("GET /api/tasks", err);
  }
}

/** Body: { title, description?, priority?, dueOn?, assignedTo? } */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("tasks:manage");
    if (!auth.ok) return auth.response;
    return reply(await createTask(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/tasks", err);
  }
}

/** Body: { id, ...changes }. An assignee may only change the status. */
export async function PATCH(request: Request) {
  try {
    const auth = await requireAnyPermission(["tasks:manage", "tasks:own"]);
    if (!auth.ok) return auth.response;
    const manage = scopeFor(auth.ctx.role, "tasks:manage") !== null;
    return reply(await updateTask(db, actorOf(auth.ctx), manage, await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/tasks", err);
  }
}

/** ?id=<task id> */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("tasks:manage");
    if (!auth.ok) return auth.response;
    return reply(await deleteTask(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/tasks", err);
  }
}
