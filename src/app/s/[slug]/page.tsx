import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { schoolBySlug } from "@/lib/school/schools";
import { SchoolSignIn } from "./SchoolSignIn";

/**
 * /s/<slug>: a school's own sign-in page (M2 step 3). Only that school's
 * members can sign in here; the callback checks it (`?school=<slug>`).
 * Unknown and suspended schools are a 404.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const school = await schoolBySlug(db, (await params).slug);
  return { title: school ? `${school.name} · Sign in` : "School not found" };
}

export default async function SchoolPage({ params }: { params: Promise<{ slug: string }> }) {
  const school = await schoolBySlug(db, (await params).slug);
  if (!school) notFound();
  return <SchoolSignIn name={school.name} slug={school.slug} />;
}
