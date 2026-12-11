"use client";

/**
 * The parent's dashboard (M2 step 5): for each linked child, released
 * results with teachers' comments, attendance and study materials; and the
 * family's fees, paid online through Paystack. Reach is the "children"
 * scope: only children the school has linked to this parent.
 */
import { useState } from "react";
import { Bell, BookMarked, ClipboardCheck, GraduationCap, LayoutDashboard, MessageSquare, Wallet } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import ResultsView from "@/components/family/ResultsView";
import AttendanceView, { attendanceSummary } from "@/components/family/AttendanceView";
import MaterialsView from "@/components/family/MaterialsView";
import FeesView from "@/components/family/FeesView";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import { useChildren, useCurrentTerm } from "@/components/family/use-family";
import { naira, owed, type Invoice } from "@/components/finance/money";
import { Badge, Loading, Panel, SectionHeader, studentName, type StudentRow } from "@/components/school-admin/kit";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "results", label: "Results", icon: GraduationCap },
  { id: "attendance", label: "Attendance", icon: ClipboardCheck },
  { id: "fees", label: "Fees", icon: Wallet },
  { id: "materials", label: "Study materials", icon: BookMarked },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

/** Paystack returns the parent to /dashboard?trxref=…&reference=… (#17). */
const paystackReturn = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("reference"));

export default function ParentDashboard() {
  const [reference] = useState(paystackReturn);
  const [active, setActive] = useState<SectionId>(reference ? "fees" : "overview");
  const { data: children, error } = useChildren();
  const [childId, setChildId] = useState<string | null>(null);
  const child = children?.find((c) => c.id === childId) ?? children?.[0];
  const open = (section: SectionId, id?: string) => { if (id) setChildId(id); setActive(section); };

  const perChild = (title: string, render: (c: StudentRow) => React.ReactNode) => (
    <div>
      <SectionHeader title={title} intro={child ? `${studentName(child)}${child.className ? `, ${child.className}` : ""}` : ""} />
      {children && children.length > 1 && <ChildPicker list={children} selected={child?.id} onSelect={setChildId} />}
      {child ? render(child) : <NoChildren loading={!children} />}
    </div>
  );

  return (
    <DashboardShell sections={SECTIONS} active={active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Parent">
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {active === "overview" && <Overview list={children} open={open} />}
      {active === "results" && perChild("Results", (c) => <ResultsView key={c.id} studentId={c.id} firstName={c.firstName} />)}
      {active === "attendance" && perChild("Attendance", (c) => <AttendanceView key={c.id} studentId={c.id} firstName={c.firstName} />)}
      {active === "materials" && perChild("Study materials", (c) => <MaterialsView key={c.id} studentId={c.id} firstName={c.firstName} />)}
      {active === "fees" && (
        <div>
          <SectionHeader title="Fees" intro="School fees for your children, and what you've paid." />
          <FeesView returnReference={reference} />
        </div>
      )}
      {active === "announcements" && <AnnouncementsSection />}
      {active === "messages" && <MessagesSection intro="Message your school's staff, such as your child's teachers or the school office." />}
    </DashboardShell>
  );
}

function ChildPicker({ list, selected, onSelect }: { list: StudentRow[]; selected?: string; onSelect: (id: string) => void }) {
  return (
    <div role="tablist" aria-label="Child" className="flex flex-wrap gap-2 mb-6">
      {list.map((c) => (
        <button
          key={c.id}
          role="tab"
          aria-selected={selected === c.id}
          onClick={() => onSelect(c.id)}
          className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${selected === c.id ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"}`}
        >
          {c.firstName}
        </button>
      ))}
    </div>
  );
}

function NoChildren({ loading }: { loading: boolean }) {
  if (loading) return <Loading what="your children" />;
  return (
    <Panel>
      <CardContent className="p-8 text-center text-slate-500 font-medium">
        No children are linked to your account yet. The school links them when it invites you; contact the school office if a child is missing.
      </CardContent>
    </Panel>
  );
}

function Overview({ list, open }: { list: StudentRow[] | null; open: (section: SectionId, childId?: string) => void }) {
  const { data: invoices } = useApi<Invoice[]>("/api/payments", { section: "invoices" });
  const term = useCurrentTerm();
  return (
    <div>
      <SectionHeader title="Your children" intro={term ? `${term.label}.` : "Results, attendance and fees for each of your children."} />
      {!list || list.length === 0 ? (
        <NoChildren loading={!list} />
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {list.map((c) => (
            <ChildCard
              key={c.id}
              child={c}
              termId={term?.id ?? null}
              owing={(invoices ?? []).filter((i) => i.studentId === c.id).reduce((n, i) => n + owed(i), 0)}
              feesLoaded={invoices !== null}
              open={open}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ChildCard({ child, termId, owing, feesLoaded, open }: {
  child: StudentRow;
  termId: string | null;
  owing: number;
  feesLoaded: boolean;
  open: (section: SectionId, childId?: string) => void;
}) {
  const { data: records } = useApi<{ id: string; date: string; status: "present" | "absent" | "late" | "excused"; termId: string | null }[]>("/api/attendance", { studentId: child.id });
  const thisTerm = (records ?? []).filter((r) => r.termId === termId);
  const rate = attendanceSummary(thisTerm).rate;

  return (
    <Panel>
      <CardContent className="p-6">
        <p className="text-lg font-extrabold text-slate-900">{studentName(child)}</p>
        <p className="text-sm text-slate-500 font-medium">{child.className ?? "No class this session"} · {child.admissionNo}</p>
        <dl className="grid grid-cols-2 gap-4 mt-5">
          <div>
            <dt className="text-xs font-semibold text-slate-500">Attendance this term</dt>
            <dd className="text-xl font-extrabold text-slate-800 mt-1">{records === null ? "…" : rate === null ? "—" : `${rate}%`}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-slate-500">Fees to pay</dt>
            <dd className="text-xl font-extrabold mt-1">{!feesLoaded ? "…" : owing > 0 ? <span className="text-amber-700">{naira(owing)}</span> : <Badge tone="green">all paid</Badge>}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2 mt-5">
          <Button variant="outline" size="sm" className="rounded-lg" onClick={() => open("results", child.id)}>Results</Button>
          <Button variant="outline" size="sm" className="rounded-lg" onClick={() => open("attendance", child.id)}>Attendance</Button>
          {owing > 0 && <Button size="sm" className="rounded-lg bg-slate-900 hover:bg-slate-800 text-white" onClick={() => open("fees")}>Pay fees</Button>}
        </div>
      </CardContent>
    </Panel>
  );
}
