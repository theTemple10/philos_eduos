import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { materialStorage } from "@/lib/materials/storage";
import { addMaterial, deleteMaterial, listMaterials } from "@/lib/school/materials";

/** ?studentId= (their class) or ?classId=, or neither: materials in every class the caller reaches. */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("materials:read");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    return reply(
      await listMaterials(db, actorOf(auth.ctx), auth.scope, { studentId: q.get("studentId"), classId: q.get("classId") }),
    );
  } catch (err) {
    return serverError("GET /api/materials", err);
  }
}

/**
 * Body: { title, description?, classId, subjectId?, termId?, fileUrl, fileType? }.
 * fileUrl is `storage:<path>` from /api/materials/upload, or an http(s) link.
 */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("materials:write");
    if (!auth.ok) return auth.response;
    return reply(await addMaterial(db, actorOf(auth.ctx), auth.scope, await readJson(request), materialStorage()), 201);
  } catch (err) {
    return serverError("POST /api/materials", err);
  }
}

/** ?id=<material id>. Removes the uploaded file too. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("materials:write");
    if (!auth.ok) return auth.response;
    const id = new URL(request.url).searchParams.get("id");
    return reply(await deleteMaterial(db, actorOf(auth.ctx), auth.scope, id, materialStorage()));
  } catch (err) {
    return serverError("DELETE /api/materials", err);
  }
}
