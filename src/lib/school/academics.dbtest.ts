/**
 * M2 step 2b, group 2 (#15): scores, result releases, attendance, report
 * comments and tasks against a real v2 database. Run with `npm run test:db`.
 *
 * Setup on top of seed(): First term of the current session, English taught
 * in JSS 1 Gold by Teacher Two; Teacher One teaches Maths there and is its
 * form teacher. Ada (child of Parent, own login) is in JSS 1 Gold; Bayo in JSS 2 Blue.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { myResults, saveScores, scoreSheet, studentResults } from "./scores.ts";
import { listReleases, releaseResults, withdrawRelease } from "./results.ts";
import { markAttendance, register, studentAttendance } from "./attendance.ts";
import { approveComment, deleteComment, draftWithAI, listComments, reopenComment, saveDraft, updateDraft, type Drafter } from "./comments.ts";
import { createTask, deleteTask, listTasks, updateTask } from "./tasks.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;
let term1: string;
let english: string;

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  [{ id: term1 }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.alpha}, ${s.session}, 1, '2026-09-07', '2026-12-18', true) returning id`);
  [{ id: english }] = await rows<{ id: string }>(db, sql`insert into subjects (school_id, name) values (${s.alpha}, 'English Language') returning id`);
  await db.execute(sql`insert into teaching_assignments (school_id, teacher_id, class_id, subject_id)
                       values (${s.alpha}, ${s.teacher2.membershipId}, ${s.jss1}, ${english})`);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);
const mathsSheet = () => ({ classId: s.jss1, subjectId: s.maths, termId: term1 });
const subjectsSeen = async (actor: typeof s.admin, scope: Parameters<typeof studentResults>[2]) =>
  data(await studentResults(db, actor, scope, s.ada)).terms.flatMap((t) => t.subjects.map((x) => x.subjectName)).sort();

// ---------------------------------------------------------------- scores

test("scores: a teacher fills in their sheet; totals and WAEC grades follow", async () => {
  const sheet = data(await saveScores(db, s.teacher, "assigned", {
    ...mathsSheet(),
    entries: [
      { studentId: s.ada, component: "ca1", score: 18 },
      { studentId: s.ada, component: "ca2", score: 15 },
      { studentId: s.ada, component: "exam", score: 44 },
    ],
  }));
  const ada = sheet.students.find((x) => x.studentId === s.ada)!;
  assert.deepEqual([ada.total, ada.grade, ada.complete], [77, "A1", true]);
  assert.equal(sheet.termLabel, "First term, 2026/2027");
  assert.deepEqual(sheet.components.map((c) => c.key), ["ca1", "ca2", "exam"]);
});

test("scores: teachers only reach the subjects they teach, in the classes they teach them", async () => {
  assert.equal(status(await scoreSheet(db, s.teacher, "assigned", { classId: s.jss1, subjectId: english, termId: term1 })), 404);
  assert.equal(status(await scoreSheet(db, s.teacher, "assigned", { classId: s.jss2, subjectId: s.maths, termId: term1 })), 404);
  assert.equal(status(await scoreSheet(db, s.parent, "children", mathsSheet())), 404);
  data(await saveScores(db, s.teacher2, "assigned", {
    classId: s.jss1, subjectId: english, termId: term1,
    entries: [{ studentId: s.ada, component: "ca1", score: 12 }, { studentId: s.ada, component: "ca2", score: 13 }, { studentId: s.ada, component: "exam", score: 30 }],
  }));
});

test("scores: one bad entry rejects the whole batch", async () => {
  for (const [entry, pattern] of [
    [{ studentId: s.ada, component: "ca1", score: 21 }, /out of 20/],
    [{ studentId: s.bayo, component: "ca1", score: 10 }, /isn't in JSS 1 Gold/],
    [{ studentId: s.ada, component: "project", score: 10 }, /component must be one of/],
  ] as const) {
    const r = await saveScores(db, s.teacher, "assigned", {
      ...mathsSheet(), entries: [{ studentId: s.ada, component: "ca1", score: 5 }, entry],
    });
    assert.equal(status(r), 400);
    assert.match(!r.ok ? r.error : "", pattern);
  }
  const ada = data(await scoreSheet(db, s.admin, "school", mathsSheet())).students.find((x) => x.studentId === s.ada)!;
  assert.equal(ada.components.ca1, 18, "the valid first entry was not written");
});

test("scores: a null score removes the mark, and the grade waits for every component", async () => {
  let ada = data(await saveScores(db, s.teacher, "assigned", { ...mathsSheet(), entries: [{ studentId: s.ada, component: "exam", score: null }] }))
    .students.find((x) => x.studentId === s.ada)!;
  assert.deepEqual([ada.total, ada.grade, ada.complete], [33, null, false]);
  ada = data(await saveScores(db, s.teacher, "assigned", { ...mathsSheet(), entries: [{ studentId: s.ada, component: "exam", score: 44 }] }))
    .students.find((x) => x.studentId === s.ada)!;
  assert.equal(ada.grade, "A1");
});

test("scores: before release, staff see their part and families see nothing", async () => {
  assert.deepEqual(await subjectsSeen(s.admin, "school"), ["English Language", "Mathematics"]);
  assert.deepEqual(await subjectsSeen(s.teacher, "assigned"), ["Mathematics"]);
  assert.deepEqual(await subjectsSeen(s.teacher2, "assigned"), ["English Language"]);
  assert.deepEqual(await subjectsSeen(s.parent, "children"), []);
  assert.deepEqual(data(await myResults(db, s.studentActor))!.terms, []);
  assert.equal(status(await studentResults(db, s.parent, "children", s.bayo)), 404);
  assert.equal(status(await studentResults(db, s.betaAdmin, "school", s.ada)), 404);
});

// ---------------------------------------------------------------- releases

test("release: families see the term once it's released, and it's audited", async () => {
  assert.equal(status(await releaseResults(db, s.betaAdmin, { classId: s.jss1, termId: term1 })), 404);
  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: term1 }));
  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: term1 })); // idempotent

  assert.deepEqual(await subjectsSeen(s.parent, "children"), ["English Language", "Mathematics"]);
  const mine = data(await myResults(db, s.studentActor))!;
  assert.deepEqual([mine.terms[0].released, mine.terms[0].className], [true, "JSS 1 Gold"]);
  assert.deepEqual(mine.terms[0].components.map((c) => [c.label, c.max]), [["CA 1", 20], ["CA 2", 20], ["Exam", 60]]);
  const audit = await rows<{ action: string }>(db, sql`select action from audit_log where action like 'results.%'`);
  assert.deepEqual(audit.map((a) => a.action), ["results.released"]);

  const statuses = data(await listReleases(db, s.admin, "school", term1));
  assert.deepEqual(statuses.map((r) => [r.className, r.released]), [["JSS 1 Gold", true], ["JSS 2 Blue", false]]);
  assert.deepEqual(data(await listReleases(db, s.teacher, "assigned", term1)).map((r) => r.className), ["JSS 1 Gold"]);
});

test("release: a released class-term is frozen for scores and comments", async () => {
  const r = await saveScores(db, s.teacher, "assigned", { ...mathsSheet(), entries: [{ studentId: s.ada, component: "ca1", score: 19 }] });
  assert.equal(status(r), 409);
  assert.match(!r.ok ? r.error : "", /withdraw the release/);
  assert.equal(status(await saveDraft(db, s.teacher, "assigned", { studentId: s.ada, subjectId: s.maths, termId: term1, draft: "Good work." })), 409);
});

test("release: withdrawing hides it again and unfreezes it; also audited", async () => {
  data(await withdrawRelease(db, s.admin, { classId: s.jss1, termId: term1 }));
  assert.equal(status(await withdrawRelease(db, s.admin, { classId: s.jss1, termId: term1 })), 404);
  assert.deepEqual(await subjectsSeen(s.parent, "children"), []);
  data(await saveScores(db, s.teacher, "assigned", { ...mathsSheet(), entries: [{ studentId: s.ada, component: "ca1", score: 19 }] }));
  const audit = await rows<{ action: string }>(db, sql`select action from audit_log where action like 'results.%' order by id`);
  assert.deepEqual(audit.map((a) => a.action), ["results.released", "results.withdrawn"]);
});

// ---------------------------------------------------------------- attendance

test("attendance: marking links the term; re-marking changes the same record", async () => {
  const first = data(await markAttendance(db, s.teacher, "assigned", { studentId: s.ada, date: "2026-10-05", status: "present" }));
  assert.equal(first.termId, term1);
  const again = data(await markAttendance(db, s.teacher, "assigned", { studentId: s.ada, date: "2026-10-05", status: "late" }));
  assert.deepEqual([again.id, again.status], [first.id, "late"]);
  const outside = data(await markAttendance(db, s.admin, "school", { studentId: s.bayo, date: "2026-08-01", status: "absent" }));
  assert.equal(outside.termId, null);
});

test("attendance: teachers mark only their classes; no future dates or unknown statuses", async () => {
  assert.equal(status(await markAttendance(db, s.teacher, "assigned", { studentId: s.bayo, date: "2026-10-05", status: "present" })), 404);
  assert.equal(status(await markAttendance(db, s.teacher, "assigned", { studentId: s.ada, date: "2030-01-01", status: "present" })), 400);
  assert.equal(status(await markAttendance(db, s.teacher, "assigned", { studentId: s.ada, date: "2026-10-06", status: "sick" })), 400);
});

test("attendance: parents see their child's record but not the register", async () => {
  assert.deepEqual(data(await studentAttendance(db, s.parent, "children", s.ada)).map((a) => a.status), ["late"]);
  assert.equal(status(await studentAttendance(db, s.parent, "children", s.bayo)), 404);
  assert.equal(status(await register(db, s.parent, "children", { date: "2026-10-05" })), 404);
  const reg = data(await register(db, s.teacher, "assigned", { date: "2026-10-05", classId: s.jss1 }));
  assert.deepEqual(reg.map((r) => [r.name, r.status]), [["Ada Obi", "late"]]);
  assert.equal(status(await register(db, s.teacher, "assigned", { date: "2026-10-05", classId: s.jss2 })), 404);
});

// ---------------------------------------------------------------- report comments

test("comments: subject comments by the subject teacher; the general one by the form teacher", async () => {
  data(await saveDraft(db, s.teacher, "assigned", { studentId: s.ada, subjectId: s.maths, termId: term1, draft: "Ada works carefully." }));
  data(await saveDraft(db, s.teacher, "assigned", { studentId: s.ada, termId: term1, draft: "A pleasant, hardworking pupil." }));
  assert.equal(status(await saveDraft(db, s.teacher2, "assigned", { studentId: s.ada, subjectId: s.maths, termId: term1, draft: "x" })), 404);
  assert.equal(status(await saveDraft(db, s.teacher2, "assigned", { studentId: s.ada, termId: term1, draft: "x" })), 404);
  assert.equal(status(await saveDraft(db, s.teacher, "assigned", { studentId: s.bayo, subjectId: s.maths, termId: term1, draft: "x" })), 404);
  const t2 = data(await saveDraft(db, s.teacher2, "assigned", { studentId: s.ada, subjectId: english, termId: term1, draft: "Reads well." }));
  assert.equal(t2.subjectName, "English Language");
});

test("comments: each teacher lists only their own subjects' and form class comments", async () => {
  const t1 = data(await listComments(db, s.teacher, "assigned", {})) as { subjectName: string | null }[];
  assert.deepEqual(t1.map((c) => c.subjectName ?? "(general)").sort(), ["(general)", "Mathematics"]);
  const t2 = data(await listComments(db, s.teacher2, "assigned", {})) as { subjectName: string | null }[];
  assert.deepEqual(t2.map((c) => c.subjectName), ["English Language"]);
  assert.equal((data(await listComments(db, s.admin, "school", {})) as unknown[]).length, 3);
});

test("comments: approve needs real text; approved comments can't be edited", async () => {
  const [maths] = (data(await listComments(db, s.teacher, "assigned", { termId: term1 })) as { id: string; subjectName: string | null }[])
    .filter((c) => c.subjectName === "Mathematics");
  assert.equal(status(await approveComment(db, s.teacher, "assigned", { id: maths.id, finalText: "Good." })), 400);
  const approved = data(await approveComment(db, s.teacher, "assigned", { id: maths.id, finalText: "Ada works carefully and checks her answers." }));
  assert.equal(approved.status, "approved");
  assert.equal(status(await updateDraft(db, s.teacher, "assigned", { id: maths.id, draft: "changed" })), 409);
  assert.equal(status(await approveComment(db, s.teacher2, "assigned", { id: maths.id, finalText: "Taking over this comment, which isn't mine." })), 404);
});

test("comments: families get only approved text, and only once released", async () => {
  assert.deepEqual(data(await listComments(db, s.parent, "children", {})), []);
  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: term1 }));
  const seen = data(await listComments(db, s.parent, "children", {})) as Record<string, unknown>[];
  assert.deepEqual(seen.map((c) => c.finalText), ["Ada works carefully and checks her answers."]);
  assert.deepEqual(Object.keys(seen[0]).sort(), ["approvedAt", "finalText", "id", "studentId", "subjectName", "termId", "termLabel"]);
  assert.equal((data(await listComments(db, s.studentActor, "self", {})) as unknown[]).length, 1);
  const [general] = (data(await listComments(db, s.teacher, "assigned", {})) as { id: string; subjectName: string | null }[])
    .filter((c) => c.subjectName === null);
  assert.equal(status(await deleteComment(db, s.teacher, "assigned", { id: general.id })), 409);
  data(await withdrawRelease(db, s.admin, { classId: s.jss1, termId: term1 }));
  data(await deleteComment(db, s.teacher, "assigned", { id: general.id }));
});

test("comments: AI drafts are stored as drafts with the model; drafter errors pass through", async () => {
  let asked: Parameters<Drafter>[0] | null = null;
  const fake: Drafter = async (input) => { asked = input; return { ok: true, draft: "Ada has made steady progress.", model: "test-model" }; };
  // Ada's general comment was deleted above, so this starts a fresh one.
  const c = data(await draftWithAI(db, s.teacher, "assigned", { studentId: s.ada, termId: term1, rawNotes: "steady" }, fake));
  assert.deepEqual([c.status, c.model, c.draft], ["draft", "test-model", "Ada has made steady progress."]);
  assert.deepEqual([asked!.studentName, asked!.subject, asked!.term], ["Ada Obi", "General", "First term, 2026/2027"]);
  const down: Drafter = async () => ({ ok: false, status: 503, error: "AI drafting is not switched on." });
  assert.equal(status(await draftWithAI(db, s.teacher, "assigned", { studentId: s.ada, termId: term1, rawNotes: "x" }, down)), 503);

  // Maths is approved: no AI call is spent on it.
  asked = null;
  assert.equal(status(await draftWithAI(db, s.teacher, "assigned", { studentId: s.ada, subjectId: s.maths, termId: term1, rawNotes: "x" }, fake)), 409);
  assert.equal(asked, null);
});

test("comments: one per student, subject and term; saving again replaces the draft", async () => {
  const key = { studentId: s.ada, termId: term1 };
  const first = data(await saveDraft(db, s.teacher, "assigned", { ...key, draft: "A cheerful member of the class." }));
  const again = data(await saveDraft(db, s.teacher, "assigned", { ...key, draft: "A cheerful, helpful member of the class." }));
  assert.equal(again.id, first.id);
  assert.deepEqual([again.draft, again.model], ["A cheerful, helpful member of the class.", "manual"]);

  // Two saves at once still make one comment.
  await Promise.all([
    saveDraft(db, s.teacher, "assigned", { ...key, draft: "Version one of the comment." }),
    saveDraft(db, s.teacher, "assigned", { ...key, draft: "Version two of the comment." }),
  ]);
  const [{ n }] = await rows<{ n: number }>(db, sql`
    select count(*)::int as n from report_comments where student_id = ${s.ada} and term_id = ${term1} and subject_id is null`);
  assert.equal(n, 1);

  // Approved maths can't take a new draft.
  assert.equal(status(await saveDraft(db, s.teacher, "assigned", { ...key, subjectId: s.maths, draft: "Another go at maths." })), 409);
});

test("comments: reopening turns an approved comment back into a draft, but not once released", async () => {
  const [maths] = (data(await listComments(db, s.teacher, "assigned", { termId: term1 })) as { id: string; subjectName: string | null; status: string }[])
    .filter((c) => c.subjectName === "Mathematics");
  assert.equal(maths.status, "approved");
  assert.equal(status(await reopenComment(db, s.teacher2, "assigned", { id: maths.id })), 404);

  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: term1 }));
  assert.equal(status(await reopenComment(db, s.teacher, "assigned", { id: maths.id })), 409);
  data(await withdrawRelease(db, s.admin, { classId: s.jss1, termId: term1 }));

  const reopened = data(await reopenComment(db, s.teacher, "assigned", { id: maths.id }));
  assert.deepEqual([reopened.status, reopened.draft, reopened.finalText, reopened.approvedAt], ["draft", "Ada works carefully and checks her answers.", null, null]);
  assert.equal(status(await reopenComment(db, s.teacher, "assigned", { id: maths.id })), 409);
  data(await updateDraft(db, s.teacher, "assigned", { id: maths.id, draft: "Ada works carefully and always checks her answers." }));
});

// ---------------------------------------------------------------- tasks

test("tasks: the admin assigns to staff only; assignees see and move their own", async () => {
  const task = data(await createTask(db, s.admin, { title: "Collect lesson notes", priority: "high", dueOn: "2026-12-15", assignedTo: s.teacher.userId }));
  assert.equal(task.assigneeName, "Teacher One");
  assert.equal(status(await createTask(db, s.admin, { title: "x", assignedTo: s.parent.userId })), 400);
  assert.equal(status(await createTask(db, s.admin, { title: "x", assignedTo: s.betaTeacher.userId })), 400);

  assert.deepEqual((await listTasks(db, s.teacher, false)).map((t) => t.title), ["Collect lesson notes"]);
  assert.deepEqual(await listTasks(db, s.teacher2, false), []);
  assert.equal(data(await updateTask(db, s.teacher, false, { id: task.id, status: "in_progress" })).status, "in_progress");
  assert.equal(status(await updateTask(db, s.teacher, false, { id: task.id, title: "Renamed" })), 400);
  assert.equal(status(await updateTask(db, s.teacher2, false, { id: task.id, status: "completed" })), 404);
  assert.equal(data(await updateTask(db, s.admin, true, { id: task.id, assignedTo: s.registrar.userId, dueOn: null })).assigneeName, "Alpha Registrar");
  assert.equal(status(await deleteTask(db, s.betaAdmin, task.id)), 404);
  data(await deleteTask(db, s.admin, task.id));
});
