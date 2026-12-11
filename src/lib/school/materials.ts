/**
 * Learning materials (M2 step 2b, #15, #4): uploaded files in the private
 * `materials` bucket under <school>/<class>/, or http(s) links.
 *
 * `materials:read` follows the class scope: all classes (school), the
 * classes a teacher teaches, children's classes, a student's own class.
 * `materials:write`: school scope, or a teacher for a class (and subject)
 * they teach. Storage is passed in, so the rules are tested without Supabase.
 */
import { sql } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import {
  checkMaterialFile,
  isPathInScope,
  isSafeExternalUrl,
  materialStoragePath,
  STORAGE_URL_PREFIX,
  storagePathOf,
} from "../materials/files.ts";
import { materialFileHref } from "../materials/links.ts";
import { classReach } from "./classes.ts";
import { asBody, fail, notFound, ok, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { studentReach } from "./students.ts";

export type MaterialStorage = {
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
};

export type MaterialView = {
  id: string;
  title: string;
  description: string | null;
  classId: string;
  className: string;
  subjectId: string | null;
  subjectName: string | null;
  termId: string | null;
  fileType: string;
  /** Open through the access check: /api/materials/file?id=… */
  href: string;
  isLink: boolean;
  uploadedBy: string | null;
  uploaderName: string | null;
  createdAt: string;
};

type Row = Omit<MaterialView, "href" | "isLink"> & { fileUrl: string };
const toView = ({ fileUrl, ...r }: Row): MaterialView => ({ ...r, href: materialFileHref(r.id), isLink: !storagePathOf(fileUrl) });

const SELECT = sql`
  select m.id, m.title, m.description, m.class_id as "classId", c.name as "className",
         m.subject_id as "subjectId", sub.name as "subjectName", m.term_id as "termId",
         m.file_type as "fileType", m.file_url as "fileUrl", m.uploaded_by as "uploadedBy",
         coalesce(u.name, u.email) as "uploaderName", m.created_at as "createdAt"
    from study_materials m
    join classes c on c.id = m.class_id
    left join subjects sub on sub.id = m.subject_id
    left join users u on u.id = m.uploaded_by`;

/** Query: studentId? (their current class), classId?, or neither (every reachable class). */
export function listMaterials(
  db: Db,
  actor: Actor,
  scope: Scope,
  query: { studentId?: unknown; classId?: unknown },
): Promise<Result<MaterialView[]>> {
  return run(async () => {
    let only = sql``;
    if (query.studentId != null) {
      const studentId = readUuid({ studentId: query.studentId }, "studentId", { required: true })!;
      const [st] = await rows<{ classId: string | null }>(
        db,
        sql`select e.class_id as "classId" from students s
              left join (enrollments e join academic_sessions a on a.id = e.session_id and a.is_current) on e.student_id = s.id
             where s.id = ${studentId} and s.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}`,
      );
      if (!st) return notFound("That student");
      if (!st.classId) return ok([]);
      only = sql`and m.class_id = ${st.classId}`;
    } else if (query.classId != null) {
      const classId = readUuid({ classId: query.classId }, "classId", { required: true })!;
      const reachable = await rows(db, sql`select 1 from classes c where c.id = ${classId} and c.school_id = ${actor.schoolId} and ${classReach(actor, scope)}`);
      if (reachable.length === 0) return notFound("That class");
      only = sql`and m.class_id = ${classId}`;
    }
    const found = await rows<Row>(
      db,
      sql`${SELECT} where m.school_id = ${actor.schoolId} and ${classReach(actor, scope)} ${only}
          order by m.created_at desc`,
    );
    return ok(found.map(toView));
  });
}

/** May the caller add materials to this class (and subject)? */
async function mayWrite(db: Db, actor: Actor, scope: Scope, classId: string, subjectId: string | null): Promise<boolean> {
  if (scope === "school") {
    return (await rows(db, sql`select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}`)).length > 0;
  }
  if (scope !== "assigned") return false;
  const found = await rows(
    db,
    sql`select 1 from teaching_assignments ta join classes c on c.id = ta.class_id
         where ta.teacher_id = ${actor.membershipId} and ta.class_id = ${classId} and c.school_id = ${actor.schoolId}
           ${subjectId ? sql`and ta.subject_id = ${subjectId}` : sql``}`,
  );
  return found.length > 0;
}

/** Body: { title, description?, classId, subjectId?, termId?, fileUrl, fileType? } */
export function addMaterial(db: Db, actor: Actor, scope: Scope, input: unknown, storage: MaterialStorage): Promise<Result<MaterialView>> {
  return run(async () => {
    const body = asBody(input);
    const title = readText(body, "title", { required: true, max: 200 })!;
    const description = readText(body, "description", { nullable: true, max: 2000 }) ?? null;
    const classId = readUuid(body, "classId", { required: true })!;
    const subjectId = readUuid(body, "subjectId", { nullable: true }) ?? null;
    const termId = readUuid(body, "termId", { nullable: true }) ?? null;
    const fileUrl = readText(body, "fileUrl", { required: true, max: 2000 })!;

    if (!(await mayWrite(db, actor, scope, classId, subjectId))) return notFound("That class");
    if (subjectId && (await rows(db, sql`select 1 from subjects where id = ${subjectId} and school_id = ${actor.schoolId}`)).length === 0) {
      return notFound("That subject");
    }
    if (termId && (await rows(db, sql`select 1 from terms where id = ${termId} and school_id = ${actor.schoolId}`)).length === 0) {
      return notFound("That term");
    }

    // An upload must sit in this school's and class's folder and really exist;
    // its type comes from our rules, not the request. Otherwise it's a link.
    let fileType: string;
    const path = storagePathOf(fileUrl);
    if (path) {
      if (!isPathInScope(path, actor.schoolId, classId)) return fail(400, "That file doesn't belong to this class.");
      const rule = checkMaterialFile({ name: path, size: 1 });
      if (!rule.ok) return fail(400, rule.error);
      if (!(await storage.exists(path))) return fail(400, "The upload didn't finish. Please choose the file and try again.");
      fileType = rule.label;
    } else {
      if (!isSafeExternalUrl(fileUrl)) return fail(400, "Links must start with http:// or https://.");
      fileType = readText(body, "fileType", { max: 20 }) ?? "Link";
    }

    const [created] = await rows<{ id: string }>(
      db,
      sql`insert into study_materials (school_id, class_id, subject_id, term_id, title, description, file_url, file_type, uploaded_by)
          values (${actor.schoolId}, ${classId}, ${subjectId}, ${termId}, ${title}, ${description}, ${fileUrl}, ${fileType.slice(0, 20)}, ${actor.userId})
          returning id`,
    );
    const [row] = await rows<Row>(db, sql`${SELECT} where m.id = ${created.id}`);
    return ok(toView(row));
  });
}

/** School scope may delete any material; a teacher their own uploads or their classes'. The file goes too. */
export function deleteMaterial(db: Db, actor: Actor, scope: Scope, id: unknown, storage: MaterialStorage): Promise<Result<{ id: string }>> {
  return run(async () => {
    const materialId = readUuid({ id }, "id", { required: true })!;
    const [m] = await rows<{ classId: string; fileUrl: string; uploadedBy: string | null }>(
      db,
      sql`select class_id as "classId", file_url as "fileUrl", uploaded_by as "uploadedBy"
            from study_materials where id = ${materialId} and school_id = ${actor.schoolId}`,
    );
    if (!m) return notFound("That material");
    const allowed = scope === "school" || (scope === "assigned" && (m.uploadedBy === actor.userId || (await mayWrite(db, actor, scope, m.classId, null))));
    if (!allowed) return notFound("That material");

    await db.execute(sql`delete from study_materials where id = ${materialId}`);
    // A storage failure leaves an unreferenced file but must not undo the delete.
    const path = storagePathOf(m.fileUrl);
    if (path && isPathInScope(path, actor.schoolId)) {
      await storage.remove(path).catch((err) => console.error("material file removal failed", path, err));
    }
    return ok({ id: materialId });
  });
}

/** What opening a material means: an external link, or a storage file to sign. */
export type OpenTarget = { kind: "link"; url: string } | { kind: "file"; path: string; downloadName: string };

export function openMaterial(db: Db, actor: Actor, scope: Scope, id: unknown): Promise<Result<OpenTarget>> {
  return run<OpenTarget>(async () => {
    const materialId = readUuid({ id }, "id", { required: true })!;
    const [m] = await rows<{ classId: string; fileUrl: string }>(
      db,
      sql`select m.class_id as "classId", m.file_url as "fileUrl" from study_materials m join classes c on c.id = m.class_id
           where m.id = ${materialId} and m.school_id = ${actor.schoolId} and ${classReach(actor, scope)}`,
    );
    if (!m) return notFound("That material");
    const path = storagePathOf(m.fileUrl);
    if (!path) return isSafeExternalUrl(m.fileUrl) ? ok({ kind: "link", url: m.fileUrl }) : notFound("That material");
    if (!isPathInScope(path, actor.schoolId, m.classId)) return notFound("That material");
    // The original name, without our random prefix.
    return ok({ kind: "file", path, downloadName: path.split("/").pop()!.replace(/^[0-9a-f]{16}-/, "") });
  });
}

/** Where a new upload may go. Body: { classId, fileName, fileSize }. */
export function uploadTarget(
  db: Db,
  actor: Actor,
  scope: Scope,
  input: unknown,
  random: string,
): Promise<Result<{ path: string; contentType: string; fileType: string }>> {
  return run(async () => {
    const body = asBody(input);
    const classId = readUuid(body, "classId", { required: true })!;
    const fileName = readText(body, "fileName", { required: true, max: 200 })!;
    const fileSize = body.fileSize;
    if (typeof fileSize !== "number") return fail(400, "fileSize is required.");
    if (!(await mayWrite(db, actor, scope, classId, null))) return notFound("That class");
    const file = checkMaterialFile({ name: fileName, size: fileSize });
    if (!file.ok) return fail(400, file.error);
    return ok({ path: materialStoragePath(actor.schoolId, classId, fileName, random), contentType: file.mime, fileType: file.label });
  });
}

/** Discard an upload that never got saved as a material. */
export function discardUpload(db: Db, actor: Actor, scope: Scope, path: unknown, storage: MaterialStorage): Promise<Result<{ path: string }>> {
  return run(async () => {
    const key = typeof path === "string" ? path : "";
    if (!isPathInScope(key, actor.schoolId)) return notFound("That file");
    const classId = key.split("/")[1] ?? "";
    if (!(await mayWrite(db, actor, scope, classId, null).catch(() => false))) return notFound("That file");
    const used = await rows(db, sql`select 1 from study_materials where file_url = ${STORAGE_URL_PREFIX + key}`);
    if (used.length > 0) return fail(409, "That file belongs to a saved material.");
    await storage.remove(key).catch((err) => console.error("discard upload failed", key, err));
    return ok({ path: key });
  });
}
