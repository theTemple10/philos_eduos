import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createAdminClient } from "@/lib/supabase/admin";
import { MATERIALS_BUCKET } from "@/lib/materials/files";
import { materialStorage } from "@/lib/materials/storage";
import { discardUpload, uploadTarget } from "@/lib/school/materials";

/**
 * Learning-material uploads (issue #4).
 *
 * Files don't pass through this server: Vercel caps request bodies at
 * about 4.5 MB. Instead:
 *   1. POST here with the file's name, size and class. We check the caller,
 *      the class and the file, then return a one-time signed upload URL for
 *      a key inside <school>/<class>/.
 *   2. The browser uploads straight to Supabase Storage with that token.
 *      The private bucket also enforces the size limit and MIME list.
 *   3. The browser saves the material (POST /api/materials), which checks
 *      the key's scope and that the file really exists.
 * If step 3 fails, the browser calls DELETE here so no orphan file remains.
 */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("materials:write");
    if (!auth.ok) return auth.response;
    const target = await uploadTarget(db, actorOf(auth.ctx), auth.scope, await readJson(request), randomBytes(8).toString("hex"));
    if (!target.ok) return reply(target);

    const { data, error } = await createAdminClient().storage.from(MATERIALS_BUCKET).createSignedUploadUrl(target.data.path);
    if (error || !data) {
      console.error("createSignedUploadUrl failed", error);
      return NextResponse.json({ error: "File storage isn't available right now. Please try again." }, { status: 503 });
    }
    return NextResponse.json({ path: data.path, token: data.token, contentType: target.data.contentType, fileType: target.data.fileType });
  } catch (err) {
    return serverError("POST /api/materials/upload", err);
  }
}

/** ?path=<storage key>. Discard an uploaded file that never got saved as a material. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("materials:write");
    if (!auth.ok) return auth.response;
    const path = new URL(request.url).searchParams.get("path");
    return reply(await discardUpload(db, actorOf(auth.ctx), auth.scope, path, materialStorage()));
  } catch (err) {
    return serverError("DELETE /api/materials/upload", err);
  }
}
