import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/context";

/**
 * Whether AI drafting is switched on (#40). The "Draft with AI" button only
 * appears when an Anthropic key is configured; the comment bank works
 * either way. Reports only true/false, never the key.
 */
export async function GET() {
  const auth = await requirePermission("comments:write");
  if (!auth.ok) return auth.response;
  return NextResponse.json({ available: Boolean(process.env.ANTHROPIC_API_KEY?.trim()) });
}
