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
