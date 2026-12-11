"use client";

/**
 * Announcements for every role (#15). The API decides what each person
 * sees (src/lib/school/announcements.ts); this screen only decides what
 * they may post:
 * - "school": to an audience (admin, registrar, staff);
 * - "school-or-class": to an audience, or to one class (admin, registrar);
 * - "class": to one of their own classes (teachers).
 * Leave `post` out for a read-only list (bursar, parents, students).
 */
import { useState } from "react";
import { Loader2, Megaphone, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { useAuth } from "@/hooks/use-auth";
import { apiDelete, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CardContent } from "@/components/ui/card";
import { Badge, ErrorText, Field, Loading, Panel, SectionHeader, Select, attempt, type ClassRow } from "@/components/school-admin/kit";
import { formatWhen } from "./when";

export type Announcement = {
  id: string;
  title: string;
  body: string;
  audience: "all" | "staff" | "parents" | "students";
  classId: string | null;
  className: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
};

type PostMode = "school" | "school-or-class" | "class";

const AUDIENCE_LABELS: Record<Announcement["audience"], string> = {
  all: "Everyone",
  staff: "Staff",
  parents: "Parents",
  students: "Students",
};

/** Who an announcement went to, in words. */
export function audienceLabel(a: Pick<Announcement, "audience" | "className">): string {
  if (a.className) return a.audience === "all" ? a.className : `${a.className} · ${AUDIENCE_LABELS[a.audience]}`;
  return AUDIENCE_LABELS[a.audience];
}

export default function AnnouncementsSection({ post, canDeleteAny = false }: { post?: PostMode; canDeleteAny?: boolean }) {
  const { user } = useAuth();
  const { data, isLoading, error, refetch } = useApi<Announcement[]>("/api/announcements");
  const [composing, setComposing] = useState(false);

  const remove = (a: Announcement) => {
    if (!window.confirm(`Delete "${a.title}"? Everyone who could see it will lose it.`)) return;
    attempt(() => apiDelete("/api/announcements", { id: a.id }), "Announcement deleted", refetch);
  };

  return (
    <div>
      <SectionHeader
        title="Announcements"
        intro={post ? "Share news with the school, a group, or a class." : "News from your school."}
        action={
          post && !composing ? (
            <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setComposing(true)}>
              <Plus className="w-4 h-4" /> New announcement
            </Button>
          ) : undefined
        }
      />
      {post && composing && (
        <Composer
          mode={post}
          onDone={(posted) => {
            setComposing(false);
            if (posted) refetch();
          }}
        />
      )}
      {isLoading && <Loading what="announcements" />}
      <ErrorText>{error}</ErrorText>
      <div className="space-y-4">
        {data?.length === 0 && (
          <Panel>
            <CardContent className="p-8 text-center text-sm text-slate-500 font-medium">No announcements yet.</CardContent>
          </Panel>
        )}
        {data?.map((a) => (
          <Panel key={a.id}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-800">{a.title}</h3>
                  <Badge tone={a.classId ? "amber" : "blue"}>{audienceLabel(a)}</Badge>
                </div>
                {(canDeleteAny || (user && a.authorId === user.id)) && (
                  <Button variant="ghost" size="icon" aria-label={`Delete ${a.title}`} className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full shrink-0" onClick={() => remove(a)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </div>
              <p className="text-sm text-slate-600 font-medium leading-relaxed whitespace-pre-line">{a.body}</p>
              <p className="text-xs text-slate-400 font-medium mt-3">
                {a.authorName ?? "School"} · {formatWhen(a.createdAt)}
              </p>
            </CardContent>
          </Panel>
        ))}
      </div>
    </div>
  );
}

function Composer({ mode, onDone }: { mode: PostMode; onDone: (posted: boolean) => void }) {
  const { data: classes } = useApi<ClassRow[]>(mode === "school" ? null : "/api/classes");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<Announcement["audience"]>("all");
  const [classId, setClassId] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const toClass = mode === "class" || classId !== "";
  // A class announcement goes to the class's parents and students, so "staff" doesn't apply.
  const audiences = (Object.keys(AUDIENCE_LABELS) as Announcement["audience"][]).filter((a) => !(toClass && a === "staff"));

  const submit = async () => {
    if (!title.trim() || !body.trim()) return setProblem("Give the announcement a title and a message.");
    if (mode === "class" && !classId) return setProblem("Choose one of your classes.");
    setProblem(null);
    setBusy(true);
    const posted = await attempt(
      () => apiPost("/api/announcements", { title: title.trim(), body: body.trim(), audience, classId: classId || null }),
      "Announcement posted",
    );
    setBusy(false);
    if (posted) onDone(true);
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6 space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          {mode !== "school" && (
            <Field label="Class" hint={mode === "class" ? "Its teachers, parents and students can see it." : "Leave as the whole school, or pick one class."}>
              <Select
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  if (e.target.value && audience === "staff") setAudience("all");
                }}
              >
                <option value="">{mode === "class" ? "Choose a class…" : "Whole school"}</option>
                {classes?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Who should see it">
            <Select value={audience} onChange={(e) => setAudience(e.target.value as Announcement["audience"])}>
              {audiences.map((a) => (
                <option key={a} value={a}>
                  {toClass && a === "all" ? "Everyone in the class" : AUDIENCE_LABELS[a]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Title">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Mid-term break" className="border-slate-200/60 bg-slate-50/50" />
        </Field>
        <Field label="Message">
          <Textarea value={body} maxLength={5000} rows={5} onChange={(e) => setBody(e.target.value)} className="border-slate-200/60 bg-slate-50/50" />
        </Field>
        <ErrorText>{problem}</ErrorText>
        <div className="flex gap-2">
          <Button onClick={submit} disabled={busy} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Megaphone className="w-4 h-4" />} Post
          </Button>
          <Button variant="ghost" onClick={() => onDone(false)} disabled={busy} className="rounded-xl font-semibold">
            Cancel
          </Button>
        </div>
      </CardContent>
    </Panel>
  );
}
