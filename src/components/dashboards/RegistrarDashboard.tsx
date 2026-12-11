"use client";

/**
 * The registrar's dashboard (M2 step 5): admissions, classes for the
 * session, parents and parent invites. Permissions: students:manage,
 * guardians:manage, classes:manage (see src/lib/auth/permissions.ts).
 */
import { useState } from "react";
import { ArrowRightLeft, Bell, GraduationCap, KeyRound, LayoutDashboard, ListTodo, MessageSquare, School, UserPlus, Users } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { useInvites } from "@/hooks/use-invites";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import StudentsSection from "@/components/school-admin/StudentsSection";
import PromotionSection from "@/components/school-admin/PromotionSection";
import ParentsSection from "@/components/school-admin/ParentsSection";
import InvitesSection from "@/components/school-admin/InvitesSection";
import ClassesSection from "@/components/school-admin/ClassesSection";
import StudentLoginsSection from "@/components/school-admin/StudentLoginsSection";
import { Panel, SectionHeader, type StudentRow } from "@/components/school-admin/kit";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import TasksSection from "@/components/comms/TasksSection";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "students", label: "Students", icon: GraduationCap },
  { id: "promotion", label: "Promotion", icon: ArrowRightLeft },
  { id: "logins", label: "Student logins", icon: KeyRound },
  { id: "parents", label: "Parents", icon: Users },
  { id: "invites", label: "Parent invites", icon: UserPlus },
  { id: "classes", label: "Classes", icon: School },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
  { id: "tasks", label: "My tasks", icon: ListTodo },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export default function RegistrarDashboard() {
  const [active, setActive] = useState<SectionId>("overview");
  return (
    <DashboardShell sections={SECTIONS} active={active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Registrar">
      {active === "overview" && <Overview go={setActive} />}
      {active === "students" && <StudentsSection onPromote={() => setActive("promotion")} />}
      {active === "promotion" && <PromotionSection />}
      {active === "logins" && <StudentLoginsSection canIssue />}
      {active === "parents" && <ParentsSection onInvite={() => setActive("invites")} />}
      {active === "invites" && <InvitesSection roles={["parent"]} />}
      {active === "classes" && <ClassesSection />}
      {active === "announcements" && <AnnouncementsSection post="school-or-class" />}
      {active === "messages" && <MessagesSection />}
      {active === "tasks" && <TasksSection />}
    </DashboardShell>
  );
}

function Overview({ go }: { go: (id: SectionId) => void }) {
  const { data: students } = useApi<StudentRow[]>("/api/students");
  const { data: promotion } = useApi<{ currentSession: { name: string } | null; waiting: unknown[] }>("/api/enrolments");
  const { data: parents } = useApi<unknown[]>("/api/guardians");
  const { data: invites, isLoading: invitesLoading } = useInvites();

  const count = (n: number | undefined) => (n === undefined ? "…" : String(n));
  const cards: { label: string; value: string; note: string; section: SectionId; warn?: boolean }[] = [
    { label: "Active students", value: count(students?.filter((s) => s.status === "active").length), note: "Admit and update records", section: "students" },
    {
      label: "Without a class",
      value: count(promotion?.waiting.length),
      note: promotion?.currentSession ? `For ${promotion.currentSession.name}` : "No current session set",
      section: "promotion",
      warn: (promotion?.waiting.length ?? 0) > 0,
    },
    { label: "Parents", value: count(parents?.length), note: "Linked to their children", section: "parents" },
    { label: "Invites waiting", value: count(invitesLoading ? undefined : invites.filter((i) => i.status === "pending").length), note: "Parents yet to join", section: "invites" },
  ];

  return (
    <div>
      <SectionHeader title="Registrar" intro="Admissions, classes for the session, and the parents linked to each child." />
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <button key={c.label} type="button" onClick={() => go(c.section)} className="text-left">
            <Panel className={`h-full hover:shadow-md transition-all ${c.warn ? "ring-1 ring-amber-200" : ""}`}>
              <CardContent className="p-6">
                <p className="text-sm font-semibold text-slate-500">{c.label}</p>
                <p className={`text-3xl font-extrabold mt-2 ${c.warn ? "text-amber-700" : "text-slate-800"}`}>{c.value}</p>
                <p className="text-xs text-slate-500 font-bold mt-2">{c.note}</p>
              </CardContent>
            </Panel>
          </button>
        ))}
      </div>
    </div>
  );
}
