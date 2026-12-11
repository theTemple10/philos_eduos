/**
 * A fresh v2 database for `npm run test:db`: the rehearsal Postgres, wiped,
 * migrated with the real drizzle/ migrations, then seeded with two schools.
 * Refuses anything that isn't a local database, like scripts/db-rehearse.mjs.
 *
 *   docker run -d --name philos-rehearsal -e POSTGRES_PASSWORD=rehearsal \
 *     -p 55432:5432 postgres:17.6
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import type { Actor, Db } from "./common.ts";

const URL_ = process.env.REHEARSAL_DATABASE_URL ?? "postgres://postgres:rehearsal@localhost:55432/postgres";

export async function freshDatabase(): Promise<{ db: Db; client: postgres.Sql; close: () => Promise<void> }> {
  const host = new URL(URL_).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(`Refusing to run: ${host} is not a local database.`);
  }
  const client = postgres(URL_, { onnotice: () => {}, max: 4 });
  await client.unsafe(`
    drop schema if exists public cascade; create schema public;
    drop schema if exists auth cascade; create schema auth;
    create table auth.users (id uuid primary key);
  `);
  execFileSync("npx", ["drizzle-kit", "migrate", "--config=drizzle.v2.config.ts"], {
    env: { ...process.env, DATABASE_URL: URL_ },
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32", // npx is npx.cmd on Windows
  });
  return { db: drizzle(client) as unknown as Db, client, close: () => client.end() };
}

type Role = "school_admin" | "registrar" | "bursar" | "teacher" | "staff" | "parent" | "student";

async function person(db: Db, schoolId: string, role: Role, name: string): Promise<Actor> {
  const userId = randomUUID();
  const email = `${name.toLowerCase().replace(/\W+/g, ".")}.${userId.slice(0, 6)}@example.test`;
  await db.execute(sql`insert into auth.users (id) values (${userId})`);
  await db.execute(sql`insert into users (id, email, name) values (${userId}, ${email}, ${name})`);
  const [m] = (await db.execute(
    sql`insert into memberships (school_id, user_id, role) values (${schoolId}, ${userId}, ${role}) returning id`,
  )) as unknown as { id: string }[];
  return { schoolId, userId, membershipId: m.id, email };
}

async function one<T = string>(db: Db, query: ReturnType<typeof sql>): Promise<T> {
  const r = (await db.execute(query)) as unknown as { id: T }[];
  return r[0].id;
}

/**
 * School A ("alpha"): current session, classes JSS 1 Gold and JSS 2 Blue,
 * Maths taught by teacher T1 in JSS 1 Gold only, students Ada (JSS 1 Gold,
 * child of parent P, own login) and Bayo (JSS 2 Blue).
 * School B ("beta"): its own admin, class and student; no current session
 * until a test adds one.
 */
export async function seed(db: Db) {
  const alpha = await one(db, sql`insert into schools (name, slug, curriculum) values ('Alpha College', 'alpha', 'waec_neco') returning id`);
  const beta = await one(db, sql`insert into schools (name, slug, curriculum) values ('Beta Academy', 'beta', 'waec_neco') returning id`);

  const admin = await person(db, alpha, "school_admin", "Alpha Admin");
  const registrar = await person(db, alpha, "registrar", "Alpha Registrar");
  const bursar = await person(db, alpha, "bursar", "Alpha Bursar");
  const teacher = await person(db, alpha, "teacher", "Teacher One");
  const teacher2 = await person(db, alpha, "teacher", "Teacher Two");
  const parent = await person(db, alpha, "parent", "Parent Ada");
  const studentActor = await person(db, alpha, "student", "Ada Student");
  const betaAdmin = await person(db, beta, "school_admin", "Beta Admin");
  const betaTeacher = await person(db, beta, "teacher", "Beta Teacher");

  const session = await one(db, sql`insert into academic_sessions (school_id, name, starts_on, ends_on, is_current)
                                    values (${alpha}, '2026/2027', '2026-09-07', '2027-07-23', true) returning id`);
  const jss1 = await one(db, sql`insert into classes (school_id, level, arm, name) values (${alpha}, 'JSS 1', 'Gold', 'JSS 1 Gold') returning id`);
  const jss2 = await one(db, sql`insert into classes (school_id, level, arm, name) values (${alpha}, 'JSS 2', 'Blue', 'JSS 2 Blue') returning id`);
  const betaClass = await one(db, sql`insert into classes (school_id, level, arm, name) values (${beta}, 'SS 1', '', 'SS 1') returning id`);
  const maths = await one(db, sql`insert into subjects (school_id, name) values (${alpha}, 'Mathematics') returning id`);
  await db.execute(sql`insert into teaching_assignments (school_id, teacher_id, class_id, subject_id)
                       values (${alpha}, ${teacher.membershipId}, ${jss1}, ${maths})`);
  await db.execute(sql`update classes set form_teacher_id = ${teacher.membershipId} where id = ${jss1}`);

  const ada = await one(db, sql`insert into students (school_id, user_id, admission_no, first_name, last_name)
                                values (${alpha}, ${studentActor.userId}, 'A/001', 'Ada', 'Obi') returning id`);
  const bayo = await one(db, sql`insert into students (school_id, admission_no, first_name, last_name)
                                 values (${alpha}, 'A/002', 'Bayo', 'Ade') returning id`);
  const betaStudent = await one(db, sql`insert into students (school_id, admission_no, first_name, last_name)
                                        values (${beta}, 'B/001', 'Chi', 'Eze') returning id`);
  await db.execute(sql`insert into enrollments (school_id, student_id, class_id, session_id) values
                       (${alpha}, ${ada}, ${jss1}, ${session}), (${alpha}, ${bayo}, ${jss2}, ${session})`);
  await db.execute(sql`insert into guardians (school_id, parent_user_id, student_id) values (${alpha}, ${parent.userId}, ${ada})`);

  return {
    alpha, beta, session, jss1, jss2, betaClass, maths, ada, bayo, betaStudent,
    admin, registrar, bursar, teacher, teacher2, parent, studentActor, betaAdmin, betaTeacher,
  };
}
