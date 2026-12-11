/**
 * M2 step 7 (#15): the audit log against a real v2 database: what the new
 * entries record (marks changed after a release, reopened comments) and how
 * the admin reads the log. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { listAudit } from "./audit.ts";
import { approveComment, reopenComment, saveDraft } from "./comments.ts";
import { releaseResults, withdrawRelease } from "./results.ts";
import { saveScores } from "./scores.ts";
import { createSubject } from "./subjects.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;
let term: string;

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  [{ id: term }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.alpha}, ${s.session}, 1, '2026-09-07', '2026-12-18', true) returning id`);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);
const sheet = () => ({ classId: s.jss1, subjectId: s.maths, termId: term });
const mark = (score: number | null, component = "ca1") => ({ ...sheet(), entries: [{ studentId: s.ada, component, score }] });
const entries = async (action: string) => data(await listAudit(db, s.admin, { area: action.split(".")[0] })).entries.filter((e) => e.action === action);

test("audit: marks are not audited before results were ever released", async () => {
  data(await saveScores(db, s.teacher, "assigned", mark(15)));
  data(await saveScores(db, s.teacher, "assigned", mark(16)));
  assert.deepEqual(await entries("scores.changed_after_release"), []);
});

test("audit: marks changed after a release was withdrawn record old and new values", async () => {
  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: term }));
  assert.equal(status(await saveScores(db, s.teacher, "assigned", mark(17))), 409, "frozen while released");
  data(await withdrawRelease(db, s.admin, { classId: s.jss1, termId: term }));

  // Re-saving an unchanged mark records nothing.
  data(await saveScores(db, s.teacher, "assigned", mark(16)));
  assert.deepEqual(await entries("scores.changed_after_release"), []);

  data(await saveScores(db, s.teacher, "assigned", {
    ...sheet(),
    entries: [
      { studentId: s.ada, component: "ca1", score: 19 },
      { studentId: s.ada, component: "ca2", score: 12 },
      { studentId: s.ada, component: "ca1", score: 19 },
    ],
  }));
  data(await saveScores(db, s.teacher, "assigned", mark(null, "ca2")));

  const [removed, changed] = await entries("scores.changed_after_release");
  assert.equal(changed.actorId, s.teacher.userId);
  assert.equal(changed.targetId, `${s.jss1}:${term}`);
  assert.deepEqual(
    (changed.details?.changes as { component: string; from: number | null; to: number | null; admissionNo: string }[]).map((c) => [c.admissionNo, c.component, c.from, c.to]),
    [["A/001", "ca1", 16, 19], ["A/001", "ca2", null, 12], ["A/001", "ca1", 16, 19]],
  );
  assert.deepEqual([changed.details?.className, changed.details?.subject], ["JSS 1 Gold", "Mathematics"]);
  assert.deepEqual((removed.details?.changes as { from: number | null; to: number | null }[]).map((c) => [c.from, c.to]), [[12, null]]);
});

test("audit: reopening an approved comment keeps the approved words", async () => {
  const draft = data(await saveDraft(db, s.teacher, "assigned", { studentId: s.ada, subjectId: s.maths, termId: term, draft: "Good." }));
  data(await approveComment(db, s.teacher, "assigned", { id: draft.id, finalText: "Ada works carefully and checks her answers." }));
  data(await reopenComment(db, s.teacher, "assigned", { id: draft.id }));

  const [reopened] = await entries("comments.reopened");
  assert.equal(reopened.targetId, s.ada);
  assert.equal(reopened.actorName, "Teacher One");
  assert.deepEqual([reopened.details?.approvedText, reopened.details?.subject, reopened.details?.commentId],
    ["Ada works carefully and checks her answers.", "Mathematics", draft.id]);
});

test("audit: a school reads its own log only, newest first, a page at a time", async () => {
  for (let i = 1; i <= 55; i++) data(await createSubject(db, s.admin, { name: `Elective ${String(i).padStart(2, "0")}` }));

  const first = data(await listAudit(db, s.admin, { area: "subjects" }));
  assert.equal(first.entries.length, 50);
  assert.equal(first.entries[0].details?.name, "Elective 55");
  assert.equal(first.entries[49].details?.name, "Elective 06");
  assert.ok(first.entries.every((e) => e.action === "subjects.created"));
  assert.ok(first.nextBefore);
  const second = data(await listAudit(db, s.admin, { area: "subjects", before: first.nextBefore }));
  assert.equal(second.entries.length, 5);
  assert.equal(second.nextBefore, null);
  const ids = [...first.entries, ...second.entries].map((e) => e.id);
  assert.deepEqual(ids, [...ids].sort((x, y) => y - x), "newest first, no overlap");
  assert.equal(new Set(ids).size, 55);

  // Everything, by target, and nothing from another school.
  assert.ok(data(await listAudit(db, s.admin)).entries.length === 50);
  assert.ok(data(await listAudit(db, s.admin, { targetId: s.ada })).entries.every((e) => e.targetId === s.ada));
  assert.deepEqual(data(await listAudit(db, s.betaAdmin)).entries, []);

  assert.equal(status(await listAudit(db, s.admin, { area: "nonsense" })), 400);
  assert.equal(status(await listAudit(db, s.admin, { before: "-3" })), 400);
});
