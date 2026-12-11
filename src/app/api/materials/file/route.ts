import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { reply, serverError } from "@/lib/api/reply";
import { createAdminClient } from "@/lib/supabase/admin";
import { MATERIALS_BUCKET } from "@/lib/materials/files";
import { openMaterial } from "@/lib/school/materials";

/**
 * Open a learning material: GET /api/materials/file?id=<materialId> (#4).
 *
 * Files sit in a private bucket. Once the caller is allowed (their class
 * scope reaches the material's class), we redirect to a signed URL that
 * expires in 5 minutes, so a copied link soon stops working. External links
 * (e.g. YouTube) are redirected to as they are.
 */
const SIGNED_URL_SECONDS = 300;

export async function GET(request: Request) {
  try {
    const auth = await requirePermission("materials:read");
    if (!auth.ok) return auth.response;
    const target = await openMaterial(db, actorOf(auth.ctx), auth.scope, new URL(request.url).searchParams.get("id"));
    if (!target.ok) return reply(target);
    if (target.data.kind === "link") return NextResponse.redirect(target.data.url, { status: 302 });

    const { data, error } = await createAdminClient()
      .storage.from(MATERIALS_BUCKET)
      .createSignedUrl(target.data.path, SIGNED_URL_SECONDS, { download: target.data.downloadName });
    if (error || !data?.signedUrl) {
      console.error("createSignedUrl failed", target.data.path, error);
      return NextResponse.json({ error: "That file isn't available right now." }, { status: 503 });
    }
    const res = NextResponse.redirect(data.signedUrl, { status: 302 });
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (err) {
    return serverError("GET /api/materials/file", err);
  }
}
