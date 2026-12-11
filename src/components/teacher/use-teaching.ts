"use client";

import { useApi } from "@/hooks/use-api";

/** The signed-in teacher (GET /api/teachers?byUser=true). */
export type MyTeaching = {
  id: string;
  name: string | null;
  email: string;
  assignments: { classId: string; className: string; subjectId: string; subjectName: string }[];
  formClasses: { id: string; name: string }[];
};

type Term = { id: string; number: number; label: string; isCurrent: boolean };
type Session = { id: string; name: string; isCurrent: boolean; terms: Term[] };

/** The teacher's classes and subjects, and the school's terms (current session first). */
export function useTeaching() {
  const me = useApi<MyTeaching | null>("/api/teachers", { byUser: "true" });
  const sessions = useApi<Session[]>("/api/sessions");
  const ordered = [...(sessions.data ?? [])].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  const terms = ordered.flatMap((s) => s.terms);
  const currentTerm = terms.find((t) => t.isCurrent) ?? null;

  /** Every class the teacher reaches: form classes first, then those they teach in. */
  const classes: { id: string; name: string; form: boolean }[] = [];
  for (const c of me.data?.formClasses ?? []) classes.push({ id: c.id, name: c.name, form: true });
  for (const a of me.data?.assignments ?? []) {
    if (!classes.some((c) => c.id === a.classId)) classes.push({ id: a.classId, name: a.className, form: false });
  }

  return { me: me.data, isLoading: me.isLoading, error: me.error, terms, currentTerm, classes };
}

/** Today's date (yyyy-mm-dd) on the device. Call once, e.g. in a useState initialiser. */
export const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
