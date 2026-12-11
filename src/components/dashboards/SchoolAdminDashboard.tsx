import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useApi } from "@/hooks/use-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  LayoutDashboard,
  BookOpen,
  GraduationCap,
  Settings as SettingsIcon,
  School,
  UserPlus,
  Wallet,
  Megaphone,
  Users,
  Library,
  CalendarRange,
  ClipboardCheck,
  ArrowRightLeft,
  HeartHandshake,
  MessageSquare,
  ListTodo,
  KeyRound,
  ScrollText,
} from "lucide-react";
import StaffSection from "@/components/school-admin/StaffSection";
import TeachingSection from "@/components/school-admin/TeachingSection";
import ClassesSection from "@/components/school-admin/ClassesSection";
import SubjectsSection from "@/components/school-admin/SubjectsSection";
import SessionsSection from "@/components/school-admin/SessionsSection";
import GradingSection from "@/components/school-admin/GradingSection";
import StudentsSection from "@/components/school-admin/StudentsSection";
import PromotionSection from "@/components/school-admin/PromotionSection";
import ParentsSection from "@/components/school-admin/ParentsSection";
import InvitesSection from "@/components/school-admin/InvitesSection";
import AuditSection from "@/components/school-admin/AuditSection";
import StudentLoginsSection from "@/components/school-admin/StudentLoginsSection";
import { type ClassRow, type StudentRow } from "@/components/school-admin/kit";
import DashboardShell from "./DashboardShell";
import FeesTabs from "@/components/finance/FeesTabs";
import { naira, owed, type Invoice } from "@/components/finance/money";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import TasksSection from "@/components/comms/TasksSection";

const INVITE_ROLES = ["teacher", "registrar", "bursar", "staff", "school_admin", "parent"];

const SECTIONS = [
  { id: "overview", label: "School Overview", icon: LayoutDashboard },
  { id: "students", label: "Students", icon: GraduationCap },
  { id: "promotion", label: "Promotion", icon: ArrowRightLeft },
  { id: "logins", label: "Student logins", icon: KeyRound },
  { id: "parents", label: "Parents", icon: HeartHandshake },
  { id: "staff", label: "Staff", icon: Users },
  { id: "teaching", label: "Teaching", icon: BookOpen },
  { id: "classes", label: "Classes", icon: School },
  { id: "subjects", label: "Subjects", icon: Library },
  { id: "sessions", label: "Sessions & Terms", icon: CalendarRange },
  { id: "grading", label: "Grading", icon: ClipboardCheck },
  { id: "invites", label: "Invites", icon: UserPlus },
  { id: "fees", label: "Fees & Invoices", icon: Wallet },
  { id: "announcements", label: "Announcements", icon: Megaphone },
  { id: "messages", label: "Messages", icon: MessageSquare },
  { id: "tasks", label: "Tasks", icon: ListTodo },
  { id: "audit", label: "Audit log", icon: ScrollText },
  { id: "settings", label: "School Settings", icon: SettingsIcon },
] as const;

type School = { name: string; curriculum: string | null; signInPage: string };
type StaffMember = { role: string; status: string };

const CURRICULUM_LABELS: Record<string, string> = {
  waec_neco: "WAEC/NECO",
  cambridge: "Cambridge",
  ib: "IB",
  american: "American",
};

function curriculumLabel(curriculum: string | null | undefined): string {
  return curriculum ? CURRICULUM_LABELS[curriculum] ?? curriculum : "—";
}

export default function SchoolAdminDashboard() {
  const { user } = useAuth();
  const school: School | null = user?.schoolName
    ? { name: user.schoolName, curriculum: user.schoolCurriculum ?? null, signInPage: `/s/${user.schoolSlug}` }
    : null;
  const [activeSection, setActiveSection] = useState("overview");

  return (
    <DashboardShell sections={SECTIONS} active={activeSection} onSelect={setActiveSection} roleLabel="School Admin">
      {activeSection === "overview" && <OverviewSection school={school} />}
      {activeSection === "students" && <StudentsSection onPromote={() => setActiveSection("promotion")} />}
      {activeSection === "promotion" && <PromotionSection />}
      {activeSection === "logins" && <StudentLoginsSection canIssue />}
      {activeSection === "parents" && <ParentsSection onInvite={() => setActiveSection("invites")} />}
      {activeSection === "staff" && <StaffSection onInvite={() => setActiveSection("invites")} />}
      {activeSection === "teaching" && <TeachingSection onInvite={() => setActiveSection("invites")} />}
      {activeSection === "classes" && <ClassesSection />}
      {activeSection === "subjects" && <SubjectsSection />}
      {activeSection === "sessions" && <SessionsSection />}
      {activeSection === "grading" && <GradingSection />}
      {activeSection === "invites" && <InvitesSection roles={INVITE_ROLES} />}
      {activeSection === "fees" && <FeesTabs />}
      {activeSection === "announcements" && <AnnouncementsSection post="school-or-class" canDeleteAny />}
      {activeSection === "messages" && <MessagesSection />}
      {activeSection === "tasks" && <TasksSection manage />}
      {activeSection === "audit" && <AuditSection />}
      {activeSection === "settings" && <SettingsSection school={school} />}
    </DashboardShell>
  );
}

function OverviewSection({ school }: { school: School | null }) {
  const { data: students } = useApi<StudentRow[]>("/api/students");
  const { data: staff } = useApi<StaffMember[]>("/api/staff");
  const { data: classes } = useApi<ClassRow[]>("/api/classes");
  const { data: invoices } = useApi<Invoice[]>("/api/payments", { section: "invoices" });

  const count = (n: number | undefined) => (n === undefined ? "…" : String(n));
  const outstanding = invoices
    ?.filter((i) => i.status === "pending" || i.status === "partial")
    .reduce((sum, i) => sum + owed(i), 0);

  const stats = [
    { label: "Students", value: count(students?.filter((s) => s.status === "active").length), change: "Active", icon: GraduationCap, color: "bg-blue-50 text-blue-600" },
    { label: "Teachers", value: count(staff?.filter((s) => s.role === "teacher" && s.status === "active").length), change: "Active teaching staff", icon: BookOpen, color: "bg-green-50 text-green-600" },
    { label: "Classes", value: count(classes?.length), change: "This school", icon: School, color: "bg-yellow-50 text-yellow-600" },
    { label: "Outstanding Fees", value: outstanding === undefined ? "…" : naira(outstanding), change: "Unpaid and part-paid", icon: Wallet, color: "bg-slate-50 text-slate-600" },
  ];

  return (
    <div>
      <div className="mb-10">
        <h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">{school?.name ?? "Your school"}</h1>
        <p className="text-slate-500 font-medium text-lg">{school ? `Curriculum: ${curriculumLabel(school.curriculum)}` : "Loading school details…"}</p>
      </div>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4 mb-10">
        {stats.map((stat) => (
          <Card key={stat.label} className="border-0 shadow-sm bg-white/60 backdrop-blur-sm hover:shadow-md transition-all border-slate-100">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-semibold text-slate-500">{stat.label}</CardTitle>
              <div className={`${stat.color} p-2 rounded-lg`}><stat.icon className="h-4 w-4" /></div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-extrabold text-slate-800">{stat.value}</div>
              <p className="text-xs text-slate-500 font-bold mt-2 bg-slate-50 inline-flex px-2 py-1 rounded-full">{stat.change}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <SchoolRecord school={school} title="School Record" />
    </div>
  );
}

function SchoolRecord({ school, title, note }: { school: School | null; title: string; note?: string }) {
  return (
    <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 max-w-3xl">
      <CardHeader><CardTitle className="text-base font-bold text-slate-800">{title}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex justify-between"><span className="text-slate-500 font-medium">Name</span><span className="font-bold text-slate-800">{school?.name ?? "—"}</span></div>
        <div className="flex justify-between"><span className="text-slate-500 font-medium">Curriculum</span><span className="font-bold text-slate-800">{curriculumLabel(school?.curriculum)}</span></div>
        <div className="flex justify-between"><span className="text-slate-500 font-medium">Sign-in page</span><span className="font-bold text-slate-800">{school?.signInPage ?? "—"}</span></div>
        {note && <p className="pt-3 text-sm text-slate-500 font-medium leading-relaxed">{note}</p>}
      </CardContent>
    </Card>
  );
}

function SettingsSection({ school }: { school: School | null }) {
  return (
    <div>
      <div className="mb-8"><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">School Settings</h1><p className="text-slate-500 font-medium">View your school&apos;s configuration.</p></div>
      <SchoolRecord school={school} title="School Profile" note="Editable school configuration (logo, domain, term dates) arrives with the settings milestone." />
    </div>
  );
}
