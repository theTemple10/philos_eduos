"use client";

/**
 * Study materials (/api/materials): notes, slides, worksheets or links for
 * a class and subject the teacher teaches. Files go straight from the
 * browser to private storage through a one-time upload slot (#4); students
 * and parents open them through the access check.
 */
import { useState } from "react";
import { toast } from "sonner";
import { ExternalLink, FileText, Link2, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPost } from "@/lib/api/client";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { MATERIAL_ACCEPT, MATERIALS_BUCKET, STORAGE_URL_PREFIX, checkMaterialFile } from "@/lib/materials/files";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, Field, Loading, Panel, SectionHeader, Select, attempt, formatDate } from "@/components/school-admin/kit";
import { useTeaching, type MyTeaching } from "./use-teaching";

type Material = {
  id: string;
  title: string;
  description: string | null;
  classId: string;
  className: string;
  subjectName: string | null;
  fileType: string;
  href: string;
  isLink: boolean;
  uploadedBy: string | null;
  uploaderName: string | null;
  createdAt: string;
};

const dark = "bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl";

export default function MaterialsSection() {
  const { me } = useTeaching();
  const { data: materials, isLoading, error, refetch } = useApi<Material[]>("/api/materials");
  const [adding, setAdding] = useState(false);
  const [classFilter, setClassFilter] = useState("");

  const classes = [...new Map((materials ?? []).map((m) => [m.classId, m.className])).entries()];
  const shown = (materials ?? []).filter((m) => !classFilter || m.classId === classFilter);

  return (
    <div>
      <SectionHeader
        title="Study materials"
        intro="Share notes, slides, worksheets or links with a class. Students and their parents can open them from their dashboards."
        action={
          me && me.assignments.length > 0 && (
            <Button className={`${dark} shadow-md`} onClick={() => setAdding((v) => !v)}>
              <Plus className="w-4 h-4" /> Add material
            </Button>
          )
        }
      />
      {adding && me && <AddMaterial me={me} onDone={() => { setAdding(false); refetch(); }} />}

      {classes.length > 1 && (
        <Select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} className="max-w-xs bg-white mb-4" aria-label="Class">
          <option value="">All my classes</option>
          {classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      )}
      {isLoading && !materials && <Loading what="materials" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {materials && shown.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">No materials yet.</CardContent></Panel>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((m) => (
          <Panel key={m.id}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    {m.isLink ? <Link2 className="w-4 h-4 shrink-0" /> : <FileText className="w-4 h-4 shrink-0" />}
                    <span className="truncate">{m.title}</span>
                  </p>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    {m.className}{m.subjectName ? ` · ${m.subjectName}` : ""} · {formatDate(m.createdAt)}{m.uploaderName ? ` · ${m.uploaderName}` : ""}
                  </p>
                  {m.description && <p className="text-sm text-slate-600 mt-2">{m.description}</p>}
                </div>
                <Badge>{m.fileType}</Badge>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <a href={m.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
                  <ExternalLink className="w-3.5 h-3.5" /> Open
                </a>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete ${m.title}`}
                  className="ml-auto text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                  onClick={() => window.confirm(`Delete "${m.title}"? Students will no longer see it.`) && attempt(() => apiDelete("/api/materials", { id: m.id }), "Material deleted", refetch)}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </CardContent>
          </Panel>
        ))}
      </div>
    </div>
  );
}

function AddMaterial({ me, onDone }: { me: MyTeaching; onDone: () => void }) {
  const first = me.assignments[0];
  const [pair, setPair] = useState(first ? `${first.classId}:${first.subjectId}` : "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [classId, subjectId] = pair.split(":");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    let fileUrl = link.trim();
    let uploaded: string | null = null;
    setBusy(true);
    try {
      if (kind === "file") {
        if (!file) throw new Error("Choose a file.");
        const check = checkMaterialFile(file);
        if (!check.ok) throw new Error(check.error);
        // 1. A one-time upload slot in this class's folder. 2. Upload straight to storage.
        const slot = await apiPost<{ path: string; token: string; contentType: string }>("/api/materials/upload", { classId, fileName: file.name, fileSize: file.size });
        const { error } = await createSupabaseClient().storage.from(MATERIALS_BUCKET).uploadToSignedUrl(slot.path, slot.token, file, { contentType: slot.contentType });
        if (error) throw new Error("The upload didn't finish. Please check your connection and try again.");
        uploaded = slot.path;
        fileUrl = `${STORAGE_URL_PREFIX}${slot.path}`;
      }
      // 3. Save the material.
      await apiPost("/api/materials", { title: title.trim(), description: description.trim() || null, classId, subjectId, fileUrl });
      uploaded = null;
      toast.success("Material added");
      onDone();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Couldn't add that material.");
      // Don't leave an unused file behind if saving failed.
      if (uploaded) apiDelete("/api/materials/upload", { path: uploaded }).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="e.g. Week 3 notes: fractions" /></Field>
          <Field label="Class and subject">
            <Select value={pair} onChange={(e) => setPair(e.target.value)}>
              {me.assignments.map((a) => <option key={`${a.classId}:${a.subjectId}`} value={`${a.classId}:${a.subjectId}`}>{a.className} · {a.subjectName}</option>)}
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Description (optional)"><Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
          </div>
          <div className="md:col-span-2 flex gap-2" role="radiogroup" aria-label="File or link">
            {(["file", "link"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`px-3 py-1.5 rounded-lg border text-sm font-semibold ${kind === k ? "bg-slate-900 text-white border-slate-900" : "border-slate-200 text-slate-600"}`}
              >
                {k === "file" ? "Upload a file" : "Share a link"}
              </button>
            ))}
          </div>
          {kind === "file" ? (
            <Field label="File" hint="PDF, Word, PowerPoint, Excel, images, audio or video, up to 25 MB.">
              <input type="file" accept={MATERIAL_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
            </Field>
          ) : (
            <Field label="Link"><Input type="url" value={link} onChange={(e) => setLink(e.target.value)} required placeholder="https://…" /></Field>
          )}
          <div className="md:col-span-2 flex items-center gap-3">
            <Button type="submit" disabled={busy} className={dark}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Add material
            </Button>
            {problem && <p role="alert" className="text-sm text-red-600 font-medium">{problem}</p>}
          </div>
        </form>
      </CardContent>
    </Panel>
  );
}
