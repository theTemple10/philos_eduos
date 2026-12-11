"use client";

import { useApi } from "@/hooks/use-api";
import type { StudentRow } from "@/components/school-admin/kit";

/** A parent's linked children (students:read at "children" scope). */
export function useChildren() {
  return useApi<StudentRow[]>("/api/students");
}

/** The signed-in student's own record, or null if their login isn't linked to one. */
export function useOwnRecord() {
  return useApi<StudentRow | null>("/api/students", { byUser: "true" });
}

type Term = { id: string; label: string; isCurrent: boolean };

/** The school's current term, if one is set. */
export function useCurrentTerm(): Term | null {
  const { data } = useApi<{ terms: Term[] }[]>("/api/sessions");
  return (data ?? []).flatMap((s) => s.terms).find((t) => t.isCurrent) ?? null;
}
