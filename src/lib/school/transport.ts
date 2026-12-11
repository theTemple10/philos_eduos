/**
 * School transport (M2 step 2b, #15): one bus record per student.
 * `transport:read` follows the student scope (all, children, self);
 * `transport:manage` (school admin, registrar) adds, updates and removes.
 */
import { sql } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { asBody, fail, Invalid, notFound, ok, readOneOf, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { studentReach } from "./students.ts";

export const TRANSPORT_STATUSES = ["at_school", "in_transit", "arrived", "delayed"] as const;

export type TransportView = {
  id: string;
  studentId: string;
  studentName: string;
  busNumber: string;
  route: string;
  driverName: string;
  driverPhone: string;
  status: string;
  location: unknown;
  updatedAt: string;
};

const SELECT = sql`
  select tr.id, tr.student_id as "studentId", s.first_name || ' ' || s.last_name as "studentName",
         tr.bus_number as "busNumber", tr.route, tr.driver_name as "driverName", tr.driver_phone as "driverPhone",
         tr.status, tr.location, tr.updated_at as "updatedAt"
    from transportation tr join students s on s.id = tr.student_id`;

export async function listTransport(db: Db, actor: Actor, scope: Scope): Promise<TransportView[]> {
  return rows<TransportView>(
    db,
    sql`${SELECT} where tr.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}
        order by tr.bus_number, s.last_name, s.first_name`,
  );
}

/** Only plain coordinates are stored: { lat, lng }. */
function readLocation(body: Record<string, unknown>): { lat: number; lng: number } | null | undefined {
  const raw = body.location;
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const loc = asBody(raw);
  const lat = loc.lat, lng = loc.lng;
  if (typeof lat !== "number" || typeof lng !== "number" || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Invalid("location must be { lat, lng } coordinates.");
  }
  return { lat, lng };
}

/** Body: { studentId, busNumber, route, driverName, driverPhone } */
export function addTransport(db: Db, actor: Actor, input: unknown): Promise<Result<TransportView>> {
  return run(
    async () => {
      const body = asBody(input);
      const studentId = readUuid(body, "studentId", { required: true })!;
      const busNumber = readText(body, "busNumber", { required: true, max: 40 })!;
      const route = readText(body, "route", { required: true, max: 200 })!;
      const driverName = readText(body, "driverName", { required: true, max: 100 })!;
      const driverPhone = readText(body, "driverPhone", { required: true, max: 30 })!;
      const found = await rows(db, sql`select 1 from students where id = ${studentId} and school_id = ${actor.schoolId}`);
      if (found.length === 0) return notFound("That student");
      const [created] = await rows<{ id: string }>(
        db,
        sql`insert into transportation (school_id, student_id, bus_number, route, driver_name, driver_phone, status)
            values (${actor.schoolId}, ${studentId}, ${busNumber}, ${route}, ${driverName}, ${driverPhone}, 'at_school')
            returning id`,
      );
      const [view] = await rows<TransportView>(db, sql`${SELECT} where tr.id = ${created.id}`);
      return ok(view);
    },
    { transportation_student_uq: "That student already has a transport record. Update it instead." },
  );
}

/** Body: { id, status?, location?, busNumber?, route?, driverName?, driverPhone? } */
export function updateTransport(db: Db, actor: Actor, input: unknown): Promise<Result<TransportView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const changes: Record<string, unknown> = {};
    const status = readOneOf(body, "status", TRANSPORT_STATUSES);
    if (status !== undefined) changes.status = status;
    for (const [key, col, max] of [
      ["busNumber", "bus_number", 40], ["route", "route", 200], ["driverName", "driver_name", 100], ["driverPhone", "driver_phone", 30],
    ] as const) {
      const value = readText(body, key, { max });
      if (value !== undefined) changes[col] = value;
    }
    const location = readLocation(body);
    if (location !== undefined) changes.location = location === null ? null : JSON.stringify(location);
    if (Object.keys(changes).length === 0) return fail(400, "Nothing to update.");

    const sets = sql.join(
      Object.entries(changes).map(([col, value]) =>
        col === "location" ? sql`location = ${value}::jsonb` : sql`${sql.identifier(col)} = ${value}`),
      sql`, `,
    );
    const updated = await rows<{ id: string }>(
      db,
      sql`update transportation set ${sets}, updated_at = now()
           where id = ${id} and school_id = ${actor.schoolId} returning id`,
    );
    if (!updated[0]) return notFound("That transport record");
    const [view] = await rows<TransportView>(db, sql`${SELECT} where tr.id = ${id}`);
    return ok(view);
  });
}

export function removeTransport(db: Db, actor: Actor, id: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const recordId = readUuid({ id }, "id", { required: true })!;
    const deleted = await rows<{ id: string }>(
      db, sql`delete from transportation where id = ${recordId} and school_id = ${actor.schoolId} returning id`);
    return deleted[0] ? ok(deleted[0]) : notFound("That transport record");
  });
}
