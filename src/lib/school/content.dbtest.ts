/**
 * M2 step 2b, group 3 (#15): announcements, messages, materials and
 * transport against a real v2 database. Run with `npm run test:db`.
 * Storage is a fake that records calls (no Supabase).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { deleteAnnouncement, listAnnouncements, postAnnouncement } from "./announcements.ts";
import { listContacts, listMessages, markRead, sendMessage, unreadCount } from "./messages.ts";
import { addMaterial, deleteMaterial, discardUpload, listMaterials, openMaterial, uploadTarget, type MaterialStorage } from "./materials.ts";
import { addTransport, listTransport, removeTransport, updateTransport } from "./transport.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;
let english: string;

const files = new Set<string>();
const removed: string[] = [];
const storage: MaterialStorage = {
  exists: async (path) => files.has(path),
  remove: async (path) => { removed.push(path); files.delete(path); },
};

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  [{ id: english }] = await rows<{ id: string }>(db, sql`insert into subjects (school_id, name) values (${s.alpha}, 'English Language') returning id`);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);
const titles = async (actor: typeof s.admin, role: Parameters<typeof listAnnouncements>[2]) =>
  (await listAnnouncements(db, actor, role)).map((a) => a.title).sort();

// ---------------------------------------------------------------- announcements

test("announcements: each audience reaches its people, and only in its school", async () => {
  data(await postAnnouncement(db, s.admin, "school", { title: "PTA meeting", body: "Saturday 10am.", audience: "parents" }));
  data(await postAnnouncement(db, s.admin, "school", { title: "Staff briefing", body: "Monday 7:30.", audience: "staff" }));
  data(await postAnnouncement(db, s.registrar, "school", { title: "Resumption", body: "School resumes on the 8th." }));
  assert.deepEqual(await titles(s.parent, "parent"), ["PTA meeting", "Resumption"]);
  assert.deepEqual(await titles(s.studentActor, "student"), ["Resumption"]);
  assert.deepEqual(await titles(s.teacher, "teacher"), ["Resumption", "Staff briefing"]);
  assert.deepEqual(await titles(s.bursar, "bursar"), ["Resumption", "Staff briefing"]);
  assert.deepEqual(await titles(s.admin, "school_admin"), ["PTA meeting", "Resumption", "Staff briefing"]);
  assert.deepEqual(await titles(s.betaAdmin, "school_admin"), []);
});

test("announcements: a teacher posts only to a class they teach, for its families", async () => {
  assert.equal(status(await postAnnouncement(db, s.teacher, "assigned", { title: "x", body: "y" })), 400);
  assert.equal(status(await postAnnouncement(db, s.teacher, "assigned", { title: "x", body: "y", classId: s.jss2 })), 404);
  assert.equal(status(await postAnnouncement(db, s.teacher, "assigned", { title: "x", body: "y", classId: s.jss1, audience: "staff" })), 400);
  const posted = data(await postAnnouncement(db, s.teacher, "assigned", { title: "Maths test Friday", body: "Chapters 1-3.", classId: s.jss1 }));
  assert.equal(posted.className, "JSS 1 Gold");

  assert.ok((await titles(s.parent, "parent")).includes("Maths test Friday"));
  assert.ok((await titles(s.studentActor, "student")).includes("Maths test Friday"));
  assert.ok((await titles(s.teacher, "teacher")).includes("Maths test Friday"));
  assert.ok(!(await titles(s.teacher2, "teacher")).includes("Maths test Friday"));
  assert.ok(!(await titles(s.bursar, "bursar")).includes("Maths test Friday"));
});

test("announcements: authors delete their own; the admin deletes any", async () => {
  const [mathsTest] = (await listAnnouncements(db, s.admin, "school_admin")).filter((a) => a.title === "Maths test Friday");
  assert.equal(status(await deleteAnnouncement(db, s.teacher2, "teacher", mathsTest.id)), 404);
  assert.equal(status(await deleteAnnouncement(db, s.betaAdmin, "school_admin", mathsTest.id)), 404);
  data(await deleteAnnouncement(db, s.teacher, "teacher", mathsTest.id));
  const [resumption] = (await listAnnouncements(db, s.admin, "school_admin")).filter((a) => a.title === "Resumption");
  data(await deleteAnnouncement(db, s.admin, "school_admin", resumption.id));
});

// ---------------------------------------------------------------- messages

test("messages: families can reach staff only; staff can reach anyone in the school", async () => {
  const parentContacts = (await listContacts(db, s.parent, "parent")).map((c) => c.role).sort();
  assert.deepEqual(parentContacts, ["bursar", "registrar", "school_admin", "teacher", "teacher"]);
  const adminContacts = (await listContacts(db, s.admin, "school_admin")).map((c) => c.role);
  assert.ok(adminContacts.includes("parent") && adminContacts.includes("student"));
  assert.ok(!(await listContacts(db, s.admin, "school_admin")).some((c) => c.userId === s.betaAdmin.userId));

  data(await sendMessage(db, s.parent, "parent", { recipientId: s.teacher.userId, body: "Is Ada coping with fractions?" }));
  assert.equal(status(await sendMessage(db, s.parent, "parent", { recipientId: s.studentActor.userId, body: "hi" })), 404);
  assert.equal(status(await sendMessage(db, s.studentActor, "student", { recipientId: s.parent.userId, body: "hi" })), 404);
  assert.equal(status(await sendMessage(db, s.teacher, "teacher", { recipientId: s.betaTeacher.userId, body: "hi" })), 404);
  assert.equal(status(await sendMessage(db, s.teacher, "teacher", { recipientId: s.teacher.userId, body: "hi" })), 400);
  data(await sendMessage(db, s.teacher, "teacher", { recipientId: s.parent.userId, body: "Yes, she is doing well." }));
});

test("messages: inbox, unread count, and only the recipient marks read", async () => {
  const inbox = await listMessages(db, s.teacher);
  assert.equal(inbox.length, 2);
  const received = inbox.find((m) => !m.mine)!;
  assert.equal(received.senderName, "Parent Ada");
  assert.deepEqual(await unreadCount(db, s.teacher), { count: 1 });
  assert.equal(status(await markRead(db, s.parent, { id: received.id })), 404);
  data(await markRead(db, s.teacher, { id: received.id }));
  assert.deepEqual(await unreadCount(db, s.teacher), { count: 0 });
  assert.equal((await listMessages(db, s.teacher2)).length, 0);
});

// ---------------------------------------------------------------- materials

test("materials: teachers add to classes and subjects they teach; links must be http(s)", async () => {
  const link = data(await addMaterial(db, s.teacher, "assigned", {
    title: "Fractions video", classId: s.jss1, subjectId: s.maths, fileUrl: "https://youtube.com/watch?v=abc", fileType: "Video",
  }, storage));
  assert.deepEqual([link.isLink, link.href.startsWith("/api/materials/file?id=")], [true, true]);
  assert.equal(status(await addMaterial(db, s.teacher, "assigned", { title: "x", classId: s.jss2, fileUrl: "https://a.b" }, storage)), 404);
  assert.equal(status(await addMaterial(db, s.teacher, "assigned", { title: "x", classId: s.jss1, subjectId: english, fileUrl: "https://a.b" }, storage)), 404);
  assert.equal(status(await addMaterial(db, s.teacher, "assigned", { title: "x", classId: s.jss1, fileUrl: "javascript:alert(1)" }, storage)), 400);
});

test("materials: uploads go to the school's class folder and must really exist", async () => {
  const target = data(await uploadTarget(db, s.teacher, "assigned", { classId: s.jss1, fileName: "Week 1 notes.pdf", fileSize: 2048 }, "0123456789abcdef"));
  assert.equal(target.path, `${s.alpha}/${s.jss1}/0123456789abcdef-Week-1-notes.pdf`);
  assert.equal(status(await uploadTarget(db, s.teacher, "assigned", { classId: s.jss2, fileName: "a.pdf", fileSize: 1 }, "x")), 404);
  assert.equal(status(await uploadTarget(db, s.teacher, "assigned", { classId: s.jss1, fileName: "a.exe", fileSize: 1 }, "x")), 400);

  const fileUrl = `storage:${target.path}`;
  assert.equal(status(await addMaterial(db, s.teacher, "assigned", { title: "Notes", classId: s.jss1, fileUrl }, storage)), 400, "not uploaded yet");
  files.add(target.path);
  const saved = data(await addMaterial(db, s.teacher, "assigned", { title: "Week 1 notes", classId: s.jss1, fileUrl, fileType: "lies" }, storage));
  assert.deepEqual([saved.isLink, saved.fileType], [false, "PDF"]);
  assert.equal(status(await addMaterial(db, s.admin, "school", { title: "Moved", classId: s.jss2, fileUrl }, storage)), 400, "file is in another class's folder");
});

test("materials: each family member sees their class's materials, and can open them", async () => {
  const parentView = data(await listMaterials(db, s.parent, "children", {}));
  assert.deepEqual(parentView.map((m) => m.title).sort(), ["Fractions video", "Week 1 notes"]);
  assert.equal(data(await listMaterials(db, s.studentActor, "self", {})).length, 2);
  assert.equal(status(await listMaterials(db, s.parent, "children", { studentId: s.bayo })), 404);
  assert.equal(data(await listMaterials(db, s.teacher2, "assigned", {})).length, 0);
  assert.equal(data(await listMaterials(db, s.admin, "school", { classId: s.jss2 })).length, 0);

  const notes = parentView.find((m) => m.title === "Week 1 notes")!;
  assert.deepEqual(data(await openMaterial(db, s.parent, "children", notes.id)), {
    kind: "file", path: `${s.alpha}/${s.jss1}/0123456789abcdef-Week-1-notes.pdf`, downloadName: "Week-1-notes.pdf",
  });
  const video = parentView.find((m) => m.title === "Fractions video")!;
  assert.deepEqual(data(await openMaterial(db, s.studentActor, "self", video.id)), { kind: "link", url: "https://youtube.com/watch?v=abc" });
  assert.equal(status(await openMaterial(db, s.betaAdmin, "school", notes.id)), 404);
  assert.equal(status(await openMaterial(db, s.teacher2, "assigned", notes.id)), 404);
});

test("materials: deleting removes the file; a saved file can't be discarded", async () => {
  const notes = data(await listMaterials(db, s.admin, "school", {})).find((m) => m.title === "Week 1 notes")!;
  const path = `${s.alpha}/${s.jss1}/0123456789abcdef-Week-1-notes.pdf`;
  assert.equal(status(await discardUpload(db, s.teacher, "assigned", path, storage)), 409);
  assert.equal(status(await discardUpload(db, s.teacher, "assigned", `${s.beta}/${s.betaClass}/x.pdf`, storage)), 404);
  assert.equal(status(await deleteMaterial(db, s.teacher2, "assigned", notes.id, storage)), 404);
  data(await deleteMaterial(db, s.teacher, "assigned", notes.id, storage));
  assert.deepEqual(removed, [path]);

  const stray = `${s.alpha}/${s.jss1}/fedcba9876543210-draft.pdf`;
  files.add(stray);
  data(await discardUpload(db, s.teacher, "assigned", stray, storage));
  assert.deepEqual(removed, [path, stray]);
});

// ---------------------------------------------------------------- transport

test("transport: one record per student; families see only their own", async () => {
  const ada = data(await addTransport(db, s.registrar, {
    studentId: s.ada, busNumber: "BUS-2", route: "Lekki - Ajah", driverName: "Mr Musa", driverPhone: "0803 000 0000",
  }));
  assert.equal(ada.status, "at_school");
  data(await addTransport(db, s.admin, { studentId: s.bayo, busNumber: "BUS-1", route: "Yaba", driverName: "Mrs Ade", driverPhone: "0805" }));
  assert.equal(status(await addTransport(db, s.admin, { studentId: s.ada, busNumber: "BUS-3", route: "x", driverName: "x", driverPhone: "x" })), 409);
  assert.equal(status(await addTransport(db, s.betaAdmin, { studentId: s.ada, busNumber: "B", route: "x", driverName: "x", driverPhone: "x" })), 404);

  assert.deepEqual((await listTransport(db, s.parent, "children")).map((t) => t.studentName), ["Ada Obi"]);
  assert.deepEqual((await listTransport(db, s.studentActor, "self")).map((t) => t.busNumber), ["BUS-2"]);
  assert.deepEqual((await listTransport(db, s.admin, "school")).map((t) => t.busNumber), ["BUS-1", "BUS-2"]);
});

test("transport: status and location updates are checked", async () => {
  const [ada] = await listTransport(db, s.parent, "children");
  assert.equal(status(await updateTransport(db, s.registrar, { id: ada.id, status: "lost" })), 400);
  assert.equal(status(await updateTransport(db, s.registrar, { id: ada.id, location: { lat: 200, lng: 3 } })), 400);
  assert.equal(status(await updateTransport(db, s.registrar, { id: ada.id })), 400);
  const moving = data(await updateTransport(db, s.registrar, { id: ada.id, status: "in_transit", location: { lat: 6.45, lng: 3.6 } }));
  assert.deepEqual([moving.status, moving.location], ["in_transit", { lat: 6.45, lng: 3.6 }]);
  assert.equal(status(await updateTransport(db, s.betaAdmin, { id: ada.id, status: "arrived" })), 404);
  assert.equal(status(await removeTransport(db, s.betaAdmin, ada.id)), 404);
  data(await removeTransport(db, s.admin, ada.id));
});
