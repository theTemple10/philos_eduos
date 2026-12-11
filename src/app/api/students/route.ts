import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import {
  createStudent,
  deleteStudent,
  listStudents,
  ownStudentRecord,
  updateStudent,
} from "@/lib/school/students";

/**
 * ?byUser=true  the signed-in student's own record (or null)
 * ?classId=<id> one class's current roster, if the caller reaches that class
 * otherwise     every student the caller may see
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("students:read");
    if (!auth.ok) return auth.response;
    const { searchParams } = new URL(request.url);
    const actor = actorOf(auth.ctx);
    if (searchParams.get("byUser") === "true") {
      return NextResponse.json(await ownStudentRecord(db, actor));
    }
    return reply(await listStudents(db, actor, auth.scope, searchParams.get("classId")));
  } catch (err) {
    return serverError("GET /api/students", err);
  }
}

/** Body: { admissionNo, firstName, lastName, otherNames?, dateOfBirth?, classId } */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    return reply(await createStudent(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/students", err);
  }
}

/** Body: { id, admissionNo?, firstName?, lastName?, otherNames?, dateOfBirth?, status?, classId? } */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateStudent(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/students", err);
  }
}

/** ?id=<student id>. Only for records with no history; otherwise withdraw them. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    const id = new URL(request.url).searchParams.get("id");
    return reply(await deleteStudent(db, actorOf(auth.ctx), id));
  } catch (err) {
    return serverError("DELETE /api/students", err);
  }
}
