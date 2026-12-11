"use client";

/**
 * Report comments (/api/report-comments). A subject comment for each
 * student the teacher teaches that subject to, and the general comment for
 * their form class. Write by hand, start from a suggestion (the comment
 * bank, free and offline), or draft with AI when the school has it on;
 * then approve. Parents see approved comments once results are released.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, Lock, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPost } from "@/lib/api/client";
import { REPORT_COMMENT_ACTIONS } from "@/lib/report-comments/actions";
import { BANDS, bandFor, suggestComments, type Band } from "@/lib/report-comments/bank";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Badge, Loading, Panel, SectionHeader, Select, attempt, type StudentRow } from "@/components/school-admin/kit";
import { useTeaching } from "./use-teaching";

type Comment = {
  id: string;
  studentId: string;
  subjectId: string | null;
  termId: string;
  draft: string;
  finalText: string | null;
  status: "draft" | "approved";
  model: string;
};
type SheetStudent = { studentId: string; name: string; admissionNo: string; total: number; complete: boolean; grade: string | null };
type Sheet = { released: boolean; components: { max: number }[]; students: SheetStudent[] };

/** What a comment is about: a subject in a class, or a form class's general comment. */
type Target = { key: string; classId: string; className: string; subjectId: string | null; subjectName: string | null };

const post = (body: Record<string, unknown>) => apiPost<Comment>("/api/report-comments", body);

export default function CommentsSection() {
  const { me, isLoading, terms, currentTerm } = useTeaching();
  const [pick, setPick] = useState("");
  const [termChoice, setTermChoice] = useState("");
  const termId = termChoice || currentTerm?.id || "";

  const targets: Target[] = useMemo(() => [
    ...(me?.formClasses ?? []).map((c) => ({ key: `general:${c.id}`, classId: c.id, className: c.name, subjectId: null, subjectName: null })),
    ...(me?.assignments ?? []).map((a) => ({ key: `${a.classId}:${a.subjectId}`, classId: a.classId, className: a.className, subjectId: a.subjectId, subjectName: a.subjectName })),
  ], [me]);
  const target = targets.find((t) => t.key === pick) ?? targets[0];

  const { data: ai } = useApi<{ available: boolean }>("/api/report-comments/ai-status");

  return (
    <div>
      <SectionHeader
        title="Report comments"
        intro="Write each student's comment, approve it, and it appears on the report card once the school releases the term's results."
      />
      {isLoading && !me && <Loading what="your classes" />}
      {me && targets.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">You don&apos;t have a form class or subject yet, so there are no comments to write.</CardContent></Panel>
      )}
      {target && (
        <>
          <div className="flex flex-wrap gap-3 mb-6">
            <Select value={target.key} onChange={(e) => setPick(e.target.value)} className="max-w-xs bg-white" aria-label="Which comments">
              {targets.map((t) => (
                <option key={t.key} value={t.key}>{t.subjectName ? `${t.className} · ${t.subjectName}` : `${t.className} · general comment (form class)`}</option>
              ))}
            </Select>
            <Select value={termId} onChange={(e) => setTermChoice(e.target.value)} className="max-w-xs bg-white" aria-label="Term">
              {terms.length === 0 && <option value="">No terms set up yet</option>}
              {terms.map((t) => <option key={t.id} value={t.id}>{t.label}{t.isCurrent ? " (current)" : ""}</option>)}
            </Select>
          </div>
          {termId && <CommentList key={`${target.key}:${termId}`} target={target} termId={termId} aiOn={Boolean(ai?.available)} />}
        </>
      )}
    </div>
  );
}

function CommentList({ target, termId, aiOn }: { target: Target; termId: string; aiOn: boolean }) {
  // A subject sheet gives the roster with each student's total, for suggestions; the general comment uses the class roster.
  const sheet = useApi<Sheet>(target.subjectId ? "/api/grades" : null, target.subjectId ? { classId: target.classId, subjectId: target.subjectId, termId } : undefined);
  const roster = useApi<StudentRow[]>(target.subjectId ? null : "/api/students", { classId: target.classId });
  const comments = useApi<Comment[]>("/api/report-comments", { termId });

  const outOf = (sheet.data?.components ?? []).reduce((n, c) => n + c.max, 0);
  const students: (SheetStudent | { studentId: string; name: string; admissionNo: string; total?: undefined; complete?: undefined; grade?: undefined })[] =
    target.subjectId
      ? sheet.data?.students ?? []
      : (roster.data ?? []).filter((s) => s.status === "active").map((s) => ({ studentId: s.id, name: `${s.firstName} ${s.lastName}`, admissionNo: s.admissionNo }));
  const mine = (comments.data ?? []).filter((c) => c.subjectId === target.subjectId);
  const commentFor = (studentId: string) => mine.find((c) => c.studentId === studentId);
  const approved = students.filter((s) => commentFor(s.studentId)?.status === "approved").length;
  const loading = (target.subjectId ? !sheet.data : !roster.data) || !comments.data;
  const error = sheet.error || roster.error || comments.error;

  if (error) return <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>;
  if (loading) return <Loading what="the class" />;
  if (students.length === 0) {
    return <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">No students are in {target.className} for this term.</CardContent></Panel>;
  }

  return (
    <div>
      <p className="text-sm font-medium text-slate-600 mb-4">
        <b className="text-slate-800">{approved}</b> of {students.length} approved.
      </p>
      {sheet.data?.released && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700 flex items-center gap-2">
          <Lock className="w-4 h-4" /> This term&apos;s results are released, so these comments are locked.
        </div>
      )}
      <div className="space-y-3">
        {students.map((st) => (
          <CommentCard
            key={st.studentId}
            student={st}
            percent={st.complete && outOf > 0 ? Math.round(((st.total ?? 0) / outOf) * 100) : null}
            grade={st.grade ?? null}
            subject={target.subjectName}
            subjectId={target.subjectId}
            termId={termId}
            comment={commentFor(st.studentId)}
            aiOn={aiOn}
            onChange={comments.refetch}
          />
        ))}
      </div>
    </div>
  );
}

function CommentCard({
  student, percent, grade, subject, subjectId, termId, comment, aiOn, onChange,
}: {
  student: { studentId: string; name: string; admissionNo: string };
  percent: number | null;
  grade: string | null;
  subject: string | null;
  subjectId: string | null;
  termId: string;
  comment: Comment | undefined;
  aiOn: boolean;
  onChange: () => unknown;
}) {
  const [text, setText] = useState(comment?.status === "draft" ? comment.draft : "");
  const [band, setBand] = useState<Band>(percent === null ? "good" : bandFor(percent));
  const [suggesting, setSuggesting] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const key = { studentId: student.studentId, subjectId, termId };
  const dirty = text.trim() !== (comment?.status === "draft" ? comment.draft : "").trim();

  const run = async (label: string, action: () => Promise<unknown>, success: string) => {
    setBusy(label);
    const ok = await attempt(action, success, onChange);
    setBusy(null);
    return ok;
  };

  const saveDraft = () => run("save", () => post({ action: REPORT_COMMENT_ACTIONS.saveDraft, ...key, draft: text.trim() }), "Draft saved");
  const approve = () =>
    run("approve", async () => {
      // Save first if the text changed, so the approved words are what's on screen.
      const saved = !comment || dirty ? await post({ action: REPORT_COMMENT_ACTIONS.saveDraft, ...key, draft: text.trim() }) : comment;
      await post({ action: REPORT_COMMENT_ACTIONS.approve, id: saved.id, finalText: text.trim() });
    }, `${student.name.split(" ")[0]}'s comment approved`);
  const reopen = async () => {
    if (await run("reopen", () => post({ action: REPORT_COMMENT_ACTIONS.reopen, id: comment!.id }), "Comment reopened")) setText(comment!.finalText ?? "");
  };
  const draftWithAI = async () => {
    setBusy("ai");
    try {
      const drafted = await post({ action: REPORT_COMMENT_ACTIONS.draftWithAI, ...key, rawNotes: notes.trim() || `${band} work this term` });
      setText(drafted.draft);
      await onChange();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI drafting didn't work. Write the comment by hand or use a suggestion.");
    } finally {
      setBusy(null);
    }
  };

  const approvedComment = comment?.status === "approved";

  return (
    <Panel>
      <CardContent className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <p className="text-sm font-bold text-slate-800">{student.name} <span className="text-xs text-slate-500 font-mono font-medium">{student.admissionNo}</span></p>
            {percent !== null && <p className="text-xs text-slate-500 font-medium">{subject}: {percent}%{grade ? ` · ${grade}` : ""}</p>}
          </div>
          {approvedComment ? <Badge tone="green">approved</Badge> : comment ? <Badge tone="amber">draft</Badge> : <Badge>not started</Badge>}
        </div>

        {approvedComment ? (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-sm text-slate-700 flex-1 min-w-[16rem]">{comment!.finalText}</p>
            <Button variant="ghost" size="sm" disabled={busy !== null} className="gap-1.5" onClick={reopen}>
              {busy === "reopen" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Reopen to edit
            </Button>
          </div>
        ) : (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={`Write ${student.name.split(" ")[0]}'s ${subject ? `${subject} ` : ""}comment, or start from a suggestion.`}
              aria-label={`Comment for ${student.name}`}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <Button size="sm" disabled={busy !== null || text.trim().length < 20} onClick={approve} className="bg-slate-900 hover:bg-slate-800 text-white gap-1.5 rounded-lg" title={text.trim().length < 20 ? "A comment needs at least 20 characters." : undefined}>
                {busy === "approve" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null || !dirty || text.trim() === ""} onClick={saveDraft} className="rounded-lg">
                {busy === "save" && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save draft
              </Button>
              <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setSuggesting((v) => !v)}>
                <Wand2 className="w-3.5 h-3.5" /> Suggestions
              </Button>
            </div>

            {suggesting && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="text-xs font-bold text-slate-600">Performance</span>
                  <Select value={band} onChange={(e) => setBand(e.target.value as Band)} className="max-w-[14rem] py-1.5" aria-label="Performance band">
                    {BANDS.map((b) => <option key={b.id} value={b.id}>{b.label} ({b.range})</option>)}
                  </Select>
                </div>
                <ul className="space-y-1.5">
                  {suggestComments({ name: student.name, subject: subject ?? "schoolwork", band }).map((s) => (
                    <li key={s}>
                      <button type="button" className="text-left text-sm text-slate-700 hover:text-slate-900 hover:bg-slate-50 rounded-lg p-1.5 w-full" onClick={() => { setText(s); setSuggesting(false); }}>
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
                {aiOn && (
                  <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      maxLength={300}
                      placeholder="A few words for AI, e.g. 'improved in algebra, talks in class'"
                      aria-label="Notes for AI"
                      className="flex-1 min-w-[14rem] rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                    />
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={draftWithAI} className="gap-1.5 rounded-lg">
                      {busy === "ai" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Draft with AI
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Panel>
  );
}
