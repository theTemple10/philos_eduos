"use client";

/**
 * The school's audit log (M2 step 7): who did what, newest first. Entries
 * are written by the actions themselves and can't be edited or deleted.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiGet } from "@/lib/api/client";
import { AUDIT_AREAS, AUDIT_LABELS } from "@/lib/school/audit-labels";
import { Button } from "@/components/ui/button";
import { ErrorText, Loading, Panel, SectionHeader, Select, Table } from "./kit";

type Entry = {
  id: number;
  action: string;
  actorEmail: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};
type Page = { entries: Entry[]; nextBefore: number | null };

const AREA_LABELS: Record<(typeof AUDIT_AREAS)[number], string> = {
  staff: "Staff",
  teacher: "Teachers",
  invites: "Invites",
  credential: "Student logins",
  guardian: "Parent links",
  sessions: "Sessions",
  terms: "Terms",
  subjects: "Subjects",
  assignments: "Teaching assignments",
  scheme: "Assessment scheme",
  scores: "Marks",
  comments: "Report comments",
  results: "Result releases",
  fees: "Fees",
  invoices: "Invoices",
  payments: "Payments",
  schools: "School",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;
const words = (key: string) => key.replace(/([A-Z])/g, " $1").replace(/_/g, " ").toLowerCase();

/** The details worth reading: plain values (not ids), and mark changes line by line. */
function Details({ details }: { details: Record<string, unknown> | null }) {
  if (!details) return null;
  const changes = Array.isArray(details.changes) ? (details.changes as Record<string, unknown>[]) : null;
  const plain = Object.entries(details).filter(
    ([k, v]) => k !== "changes" && !/Id$/.test(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean") && !(typeof v === "string" && UUID.test(v)),
  );
  return (
    <div className="text-xs text-slate-600 font-medium space-y-0.5">
      {plain.map(([k, v]) => (
        <p key={k}>
          <span className="text-slate-400">{words(k)}:</span> {String(v)}
        </p>
      ))}
      {changes?.slice(0, 20).map((c, i) => (
        <p key={i}>
          {String(c.admissionNo ?? c.student ?? "")} {String(c.component ?? "")}: {c.from == null ? "—" : String(c.from)} → {c.to == null ? "—" : String(c.to)}
        </p>
      ))}
      {changes && changes.length > 20 && <p className="text-slate-400">…and {changes.length - 20} more</p>}
    </div>
  );
}

export default function AuditSection() {
  const [area, setArea] = useState("");
  return (
    <div>
      <SectionHeader
        title="Audit log"
        intro="A permanent record of sensitive changes: staff and roles, student logins, marks and comments after release, fees and payments. Nobody can edit or delete it."
      />
      <label className="block max-w-xs mb-4">
        <span className="text-sm font-bold text-slate-700 block mb-2">Show</span>
        <Select value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">Everything</option>
          {AUDIT_AREAS.map((a) => (
            <option key={a} value={a}>
              {AREA_LABELS[a]}
            </option>
          ))}
        </Select>
      </label>
      <AuditList key={area} area={area} />
    </div>
  );
}

function AuditList({ area }: { area: string }) {
  const first = useApi<Page>("/api/audit", area ? { area } : undefined);
  const [more, setMore] = useState<Entry[]>([]);
  const [next, setNext] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const entries = [...(first.data?.entries ?? []), ...more];
  const nextBefore = next === undefined ? first.data?.nextBefore ?? null : next;

  const loadMore = async () => {
    if (!nextBefore) return;
    setBusy(true);
    setProblem(null);
    try {
      const page = await apiGet<Page>("/api/audit", { ...(area ? { area } : {}), before: String(nextBefore) });
      setMore((m) => [...m, ...page.entries]);
      setNext(page.nextBefore);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Couldn't load more.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {first.isLoading && !first.data && <Loading what="the audit log" />}
      <ErrorText>{first.error ?? problem}</ErrorText>
      <Panel>
        <Table head={["When", "Who", "What", "Details"]} empty={first.data && entries.length === 0 ? "Nothing recorded yet." : undefined}>
          {entries.map((e) => (
            <tr key={e.id} className="border-b border-slate-50 last:border-0 align-top">
              <td className="p-4 pl-6 text-xs text-slate-500 font-medium whitespace-nowrap">{when(e.createdAt)}</td>
              <td className="p-4 text-sm">
                <p className="font-bold text-slate-800">{e.actorName ?? e.actorEmail ?? (e.action === "credential.locked" ? "Sign-in check" : "System")}</p>
                {e.actorName && e.actorEmail && <p className="text-xs text-slate-500">{e.actorEmail}</p>}
              </td>
              <td className="p-4 text-sm font-semibold text-slate-700">{AUDIT_LABELS[e.action] ?? e.action}</td>
              <td className="p-4 pr-6">
                <Details details={e.details} />
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {nextBefore && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" className="gap-2 rounded-xl font-semibold" disabled={busy} onClick={loadMore}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Show older
          </Button>
        </div>
      )}
    </>
  );
}
