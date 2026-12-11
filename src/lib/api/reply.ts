import { NextResponse } from "next/server";
import type { Result } from "@/lib/school/common";

/** A data-layer result as a response: the data, or `{ error }` with its status. */
export function reply<T>(result: Result<T>, status = 200): NextResponse {
  return result.ok
    ? NextResponse.json(result.data, { status })
    : NextResponse.json({ error: result.error }, { status: result.status });
}

/** The request's JSON body, or null if it isn't valid JSON (the data layer then says so). */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function serverError(route: string, err: unknown): NextResponse {
  console.error(route, err);
  return NextResponse.json({ error: "Internal server error." }, { status: 500 });
}
