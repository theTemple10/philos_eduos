import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCHEME, checkMark, gradeFor, schemeFrom, subjectResult, termLabel } from "./assessment.ts";

test("default scheme is CA1 20 + CA2 20 + Exam 60 (D3)", () => {
  assert.deepEqual(DEFAULT_SCHEME.components.map((c) => [c.key, c.max]), [["ca1", 20], ["ca2", 20], ["exam", 60]]);
});

test("WAEC key boundaries", () => {
  const g = (t: number) => gradeFor(t, DEFAULT_SCHEME).grade;
  assert.deepEqual(
    [100, 75, 74.5, 70, 65, 60, 55, 50, 45, 40, 39.5, 0].map(g),
    ["A1", "A1", "B2", "B2", "B3", "C4", "C5", "C6", "D7", "E8", "F9", "F9"],
  );
});

test("grades scale to the scheme's own total", () => {
  const scheme = schemeFrom({
    components: [{ key: "test", label: "Test", max: 30 }, { key: "exam", label: "Exam", max: 70 }, { key: "project", label: "Project", max: 50 }],
    gradeBoundaries: [{ grade: "F9", min: 0 }, { grade: "A1", min: 75 }],
  });
  assert.equal(gradeFor(112.5, scheme).grade, "A1"); // 75% of 150; boundaries re-sorted
  assert.equal(gradeFor(112, scheme).grade, "F9");
});

test("a malformed stored scheme falls back to the default", () => {
  assert.equal(schemeFrom({ components: [], gradeBoundaries: [] }), DEFAULT_SCHEME);
  assert.equal(schemeFrom({ components: [{ key: "x" }], gradeBoundaries: [{ grade: "A", min: 0 }] }), DEFAULT_SCHEME);
  assert.equal(schemeFrom(null), DEFAULT_SCHEME);
});

test("marks are checked against the component's maximum", () => {
  assert.equal(checkMark(DEFAULT_SCHEME, "ca1", 20), null);
  assert.equal(checkMark(DEFAULT_SCHEME, "exam", 59.5), null);
  assert.match(checkMark(DEFAULT_SCHEME, "ca1", 21)!, /out of 20/);
  assert.match(checkMark(DEFAULT_SCHEME, "ca1", -1)!, /out of 20/);
  assert.match(checkMark(DEFAULT_SCHEME, "ca3", 5)!, /ca1, ca2, exam/);
  assert.match(checkMark(DEFAULT_SCHEME, "exam", "50")!, /number/);
  assert.match(checkMark(DEFAULT_SCHEME, "exam", 50.3)!, /0\.5/);
});

test("a subject is graded only once every component is in", () => {
  const subject = { subjectId: "s", subjectName: "Mathematics" };
  const partial = subjectResult(DEFAULT_SCHEME, subject, [{ component: "ca1", score: 18 }, { component: "ca2", score: 15 }]);
  assert.deepEqual([partial.complete, partial.total, partial.grade], [false, 33, null]);
  const full = subjectResult(DEFAULT_SCHEME, subject, [
    { component: "ca1", score: 18 }, { component: "ca2", score: 15 }, { component: "exam", score: 44 },
  ]);
  assert.deepEqual([full.complete, full.total, full.grade, full.remark], [true, 77, "A1", "Excellent"]);
});

test("term labels", () => {
  assert.equal(termLabel(1, "2026/2027"), "First term, 2026/2027");
  assert.equal(termLabel(3, "2026/2027"), "Third term, 2026/2027");
});
