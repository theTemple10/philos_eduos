"use client";

/**
 * The student's dashboard (M2 step 5): their released results with
 * teachers' comments, attendance and study materials. Reach is the "self"
 * scope: only their own record.
 *
 * Students sign in with an admission number and a password or PIN (step 6).
 * Until they replace one the school issued, the API refuses everything
 * else, so the dashboard shows only the form to choose their own.
 */
import { useState } from "react";
import { Bell, BookMarked, ClipboardCheck, GraduationCap, KeyRound, LayoutDashboard, MessageSquare } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { useAuth } from "@/hooks/use-auth";
import { ChangeSecretForm } from "@/components/family/ChangeSecret";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import ResultsView from "@/components/family/ResultsView";
import AttendanceView, { attendanceSummary } from "@/components/family/AttendanceView";
import MaterialsView from "@/components/family/MaterialsView";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import { useCurrentTerm, useOwnRecord } from "@/components/family/use-family";
import { Loading, Panel, SectionHeader, studentName, type StudentRow } from "@/components/school-admin/kit";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "results", label: "My results", icon: GraduationCap },
  { id: "attendance", label: "Attendance", icon: ClipboardCheck },
  { id: "materials", label: "Study materials", icon: BookMarked },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
] as const;
const SECRET_SECTION = { id: "secret", label: "Password or PIN", icon: KeyRound } as const;
const FIRST_SIGN_IN = [{ id: "secret", label: "Choose your own", icon: KeyRound }] as const;
type SectionId = (typeof SECTIONS)[number]["id"] | "secret";

export default function StudentDashboard() {
  const [active, setActive] = useState<SectionId>("overview");
  const { user } = useAuth();
  const kind = user?.secretKind ?? null;
  const mustChange = Boolean(kind && user?.mustChangeSecret);
  const { data: me, isLoading, error } = useOwnRecord();
  const sections = mustChange ? FIRST_SIGN_IN : kind ? [...SECTIONS, SECRET_SECTION] : SECTIONS;
  const what = kind === "pin" ? "PIN" : "password";

  const body = () => {
    if (!user) return <Loading what="your account" />;
    if (mustChange && kind) {
      return (
        <>
          <SectionHeader title={`Choose your own ${what}`} intro={`Welcome! Replace the ${what} the school gave you with one only you know. You'll use it from now on.`} />
          <Panel className="max-w-lg">
            <CardContent className="p-6">
              <ChangeSecretForm kind={kind} onChanged={() => window.location.assign("/dashboard")} />
            </CardContent>
          </Panel>
        </>
      );
    }
    if (active === "secret" && kind) {
      return (
        <>
          <SectionHeader title={`Your ${what}`} intro={`Change it whenever you like, and never share it. Forgotten it? The school office can give you a new one.`} />
          <Panel className="max-w-lg">
            <CardContent className="p-6">
              <ChangeSecretForm kind={kind} onChanged={() => setActive("overview")} />
            </CardContent>
          </Panel>
        </>
      );
    }
    if (active === "announcements") return <AnnouncementsSection />;
    if (active === "messages") return <MessagesSection intro="Message your teachers or the school office." />;
    if (error) return <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>;
    if (isLoading && !me) return <Loading what="your record" />;
    if (!me) {
      return (
        <Panel>
          <CardContent className="p-8 text-center text-slate-500 font-medium">
            Your login isn&apos;t linked to a student record yet. Please tell your class teacher or the school office.
          </CardContent>
        </Panel>
      );
    }
    switch (active) {
      case "secret":
      case "overview": return <Overview me={me} go={setActive} />;
      case "results": return <><SectionHeader title="My results" intro="Your results appear here once the school releases them at the end of term." /><ResultsView studentId={me.id} firstName={me.firstName} /></>;
      case "attendance": return <><SectionHeader title="Attendance" intro="Your attendance as marked by your teachers." /><AttendanceView studentId={me.id} firstName={me.firstName} /></>;
      case "materials": return <><SectionHeader title="Study materials" intro="Notes and resources your teachers have shared with your class." /><MaterialsView studentId={me.id} firstName={me.firstName} /></>;
    }
  };

  return (
    <DashboardShell sections={sections} active={mustChange ? "secret" : active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Student">
      {body()}
    </DashboardShell>
  );
}

function Overview({ me, go }: { me: StudentRow; go: (id: SectionId) => void }) {
  const term = useCurrentTerm();
  const { data: records } = useApi<{ id: string; date: string; status: "present" | "absent" | "late" | "excused"; termId: string | null }[]>("/api/attendance", { studentId: me.id });
  const rate = attendanceSummary((records ?? []).filter((r) => r.termId === term?.id)).rate;

  return (
    <div>
      <SectionHeader title={`Hello, ${me.firstName}`} intro={[me.className, term?.label].filter(Boolean).join(" · ") || studentName(me)} />
      <div className="grid gap-6 md:grid-cols-3">
        <Panel>
          <CardContent className="p-6">
            <p className="text-sm font-semibold text-slate-500">Attendance this term</p>
            <p className="text-3xl font-extrabold text-slate-800 mt-2">{records === null ? "…" : rate === null ? "—" : `${rate}%`}</p>
            <Button variant="outline" size="sm" className="rounded-lg mt-4" onClick={() => go("attendance")}>See days</Button>
          </CardContent>
        </Panel>
        <Panel>
          <CardContent className="p-6">
            <p className="text-sm font-semibold text-slate-500">Results</p>
            <p className="text-sm text-slate-600 font-medium mt-2">Released at the end of each term, with your teachers&apos; comments.</p>
            <Button variant="outline" size="sm" className="rounded-lg mt-4" onClick={() => go("results")}>My results</Button>
          </CardContent>
        </Panel>
        <Panel>
          <CardContent className="p-6">
            <p className="text-sm font-semibold text-slate-500">Study materials</p>
            <p className="text-sm text-slate-600 font-medium mt-2">Notes, slides and links from your teachers.</p>
            <Button variant="outline" size="sm" className="rounded-lg mt-4" onClick={() => go("materials")}>Open</Button>
          </CardContent>
        </Panel>
      </div>
    </div>
  );
}
