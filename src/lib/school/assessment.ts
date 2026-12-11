/**
 * Assessment scheme and grading (#27, owner decision D3). Pure: no database.
 *
 * Default scheme: CA 1 (20) + CA 2 (20) + Exam (60) = 100, graded on the
 * WAEC key. A school can store its own scheme (assessment_schemes), per
 * session or as its default.
 */

export type Component = { key: string; label: string; max: number };
export type Boundary = { grade: string; min: number; remark?: string };
export type Scheme = { components: Component[]; gradeBoundaries: Boundary[] };

export const DEFAULT_SCHEME: Scheme = {
  components: [
    { key: "ca1", label: "CA 1", max: 20 },
    { key: "ca2", label: "CA 2", max: 20 },
    { key: "exam", label: "Exam", max: 60 },
  ],
  // Highest first. Percentages of the scheme's total.
  gradeBoundaries: [
    { grade: "A1", min: 75, remark: "Excellent" },
    { grade: "B2", min: 70, remark: "Very good" },
    { grade: "B3", min: 65, remark: "Good" },
    { grade: "C4", min: 60, remark: "Credit" },
    { grade: "C5", min: 55, remark: "Credit" },
    { grade: "C6", min: 50, remark: "Credit" },
    { grade: "D7", min: 45, remark: "Pass" },
    { grade: "E8", min: 40, remark: "Pass" },
    { grade: "F9", min: 0, remark: "Fail" },
  ],
};

/** A stored scheme if it is well formed, otherwise the default. */
export function schemeFrom(stored: { components: unknown; gradeBoundaries: unknown } | null | undefined): Scheme {
  if (!stored) return DEFAULT_SCHEME;
  const components = stored.components as Component[];
  const boundaries = stored.gradeBoundaries as Boundary[];
  const okComponents =
    Array.isArray(components) &&
    components.length > 0 &&
    components.every((c) => typeof c?.key === "string" && typeof c?.label === "string" && Number(c?.max) > 0);
  const okBoundaries =
    Array.isArray(boundaries) &&
    boundaries.length > 0 &&
    boundaries.every((b) => typeof b?.grade === "string" && Number.isFinite(Number(b?.min)));
  if (!okComponents || !okBoundaries) return DEFAULT_SCHEME;
  return {
    components,
    gradeBoundaries: [...boundaries].sort((a, b) => Number(b.min) - Number(a.min)),
  };
}

export function schemeTotal(scheme: Scheme): number {
  return scheme.components.reduce((sum, c) => sum + Number(c.max), 0);
}

/** The grade for a total out of the scheme's maximum. */
export function gradeFor(total: number, scheme: Scheme): Boundary {
  const percent = (total / schemeTotal(scheme)) * 100;
  return (
    scheme.gradeBoundaries.find((b) => percent >= Number(b.min) - 1e-9) ??
    scheme.gradeBoundaries[scheme.gradeBoundaries.length - 1]
  );
}

/** Is `score` a valid mark for `component` under the scheme? Returns an error message or null. */
export function checkMark(scheme: Scheme, component: string, score: unknown): string | null {
  const c = scheme.components.find((x) => x.key === component);
  if (!c) return `component must be one of: ${scheme.components.map((x) => x.key).join(", ")}.`;
  if (typeof score !== "number" || !Number.isFinite(score)) return "score must be a number.";
  if (score < 0 || score > Number(c.max)) return `${c.label} is marked out of ${c.max}.`;
  if (Math.round(score * 2) !== score * 2) return "Marks go in steps of 0.5.";
  return null;
}

export type SubjectResult = {
  subjectId: string;
  subjectName: string;
  components: Record<string, number>;
  /** Complete when every component has a mark. */
  complete: boolean;
  total: number;
  grade: string | null;
  remark: string | null;
};

/**
 * One subject's result from its marks. The grade is only given once every
 * component is in; a half-entered result has a running total and no grade.
 */
export function subjectResult(
  scheme: Scheme,
  subject: { subjectId: string; subjectName: string },
  marks: { component: string; score: number }[],
): SubjectResult {
  const components: Record<string, number> = {};
  for (const m of marks) components[m.component] = m.score;
  const complete = scheme.components.every((c) => c.key in components);
  const total = Object.values(components).reduce((a, b) => a + b, 0);
  const grade = complete ? gradeFor(total, scheme) : null;
  return { ...subject, components, complete, total, grade: grade?.grade ?? null, remark: grade?.remark ?? null };
}

export const TERM_NAMES = ["First", "Second", "Third"] as const;

/** "First term, 2026/2027" */
export function termLabel(number: number, sessionName: string): string {
  return `${TERM_NAMES[number - 1] ?? `Term ${number}`} term, ${sessionName}`;
}

/**
 * Check a scheme a school admin is saving (M2 step 4). Returns the scheme
 * (boundaries sorted highest first) or a message saying what's wrong.
 * Stricter than `schemeFrom`, which only guards what is already stored.
 */
export function parseScheme(input: unknown): { ok: true; scheme: Scheme } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  const body = input as { components?: unknown; gradeBoundaries?: unknown } | null;
  const components = body?.components;
  const boundaries = body?.gradeBoundaries;

  if (!Array.isArray(components) || components.length < 1 || components.length > 6) {
    return bad("A scheme has 1 to 6 components (e.g. CA 1, CA 2, Exam).");
  }
  const keys = new Set<string>();
  const cleanComponents: Component[] = [];
  for (const c of components as { key?: unknown; label?: unknown; max?: unknown }[]) {
    const key = typeof c?.key === "string" ? c.key.trim() : "";
    const label = typeof c?.label === "string" ? c.label.trim() : "";
    if (!/^[a-z][a-z0-9_]{0,19}$/.test(key)) return bad("Each component needs a short key: lowercase letters, digits and _, like ca1.");
    if (keys.has(key)) return bad(`Two components share the key "${key}".`);
    keys.add(key);
    if (!label || label.length > 30) return bad(`Component "${key}" needs a label of up to 30 characters.`);
    if (typeof c.max !== "number" || !Number.isInteger(c.max) || c.max < 1 || c.max > 100) {
      return bad(`${label} must be marked out of a whole number from 1 to 100.`);
    }
    cleanComponents.push({ key, label, max: c.max });
  }

  if (!Array.isArray(boundaries) || boundaries.length < 2 || boundaries.length > 15) {
    return bad("A grading key has 2 to 15 grades.");
  }
  const grades = new Set<string>();
  const mins = new Set<number>();
  const cleanBoundaries: Boundary[] = [];
  for (const b of boundaries as { grade?: unknown; min?: unknown; remark?: unknown }[]) {
    const grade = typeof b?.grade === "string" ? b.grade.trim() : "";
    if (!grade || grade.length > 5) return bad("Each grade needs a name of up to 5 characters, like A1.");
    if (grades.has(grade)) return bad(`The grade "${grade}" appears twice.`);
    grades.add(grade);
    if (typeof b.min !== "number" || !Number.isFinite(b.min) || b.min < 0 || b.min > 100) {
      return bad(`${grade} needs a lowest percentage from 0 to 100.`);
    }
    if (mins.has(b.min)) return bad(`Two grades start at ${b.min}%.`);
    mins.add(b.min);
    const remark = typeof b.remark === "string" && b.remark.trim() ? b.remark.trim().slice(0, 40) : undefined;
    cleanBoundaries.push(remark ? { grade, min: b.min, remark } : { grade, min: b.min });
  }
  if (!mins.has(0)) return bad("The lowest grade must start at 0%, so every total gets a grade.");

  return {
    ok: true,
    scheme: { components: cleanComponents, gradeBoundaries: cleanBoundaries.sort((a, b) => b.min - a.min) },
  };
}

/** Do two schemes mark the same things (keys and maximums, in order)? Labels and grades may differ. */
export function sameComponents(a: Scheme, b: Scheme): boolean {
  return (
    a.components.length === b.components.length &&
    a.components.every((c, i) => c.key === b.components[i].key && Number(c.max) === Number(b.components[i].max))
  );
}
