import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { serverError } from "@/lib/api/reply";
import { schoolBySlug } from "@/lib/school/schools";

/** Public: an active school's name, for its sign-in page /s/<slug>. 404 otherwise. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const school = await schoolBySlug(db, (await params).slug);
    if (!school) return NextResponse.json({ error: "That school was not found." }, { status: 404 });
    return NextResponse.json(school);
  } catch (err) {
    return serverError("GET /api/schools/[slug]", err);
  }
}
