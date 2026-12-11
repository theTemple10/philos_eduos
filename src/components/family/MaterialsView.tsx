"use client";

/** Study materials for a student's class (/api/materials?studentId=). */
import { ExternalLink, FileText, Link2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { CardContent } from "@/components/ui/card";
import { Badge, Loading, Panel, formatDate } from "@/components/school-admin/kit";

type Material = { id: string; title: string; description: string | null; subjectName: string | null; fileType: string; href: string; isLink: boolean; uploaderName: string | null; createdAt: string };

export default function MaterialsView({ studentId, firstName }: { studentId: string; firstName: string }) {
  const { data, error } = useApi<Material[]>("/api/materials", { studentId });
  if (error) return <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>;
  if (!data) return <Loading what="materials" />;
  if (data.length === 0) {
    return <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">{firstName}&apos;s teachers haven&apos;t shared any materials yet.</CardContent></Panel>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {data.map((m) => (
        <Panel key={m.id}>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  {m.isLink ? <Link2 className="w-4 h-4 shrink-0" /> : <FileText className="w-4 h-4 shrink-0" />}
                  <span className="truncate">{m.title}</span>
                </p>
                <p className="text-xs text-slate-500 font-medium mt-1">{m.subjectName ?? "General"} · {formatDate(m.createdAt)}{m.uploaderName ? ` · ${m.uploaderName}` : ""}</p>
                {m.description && <p className="text-sm text-slate-600 mt-2">{m.description}</p>}
              </div>
              <Badge>{m.fileType}</Badge>
            </div>
            <a href={m.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 mt-3 text-sm font-semibold text-blue-700 hover:underline">
              <ExternalLink className="w-3.5 h-3.5" /> Open
            </a>
          </CardContent>
        </Panel>
      ))}
    </div>
  );
}
