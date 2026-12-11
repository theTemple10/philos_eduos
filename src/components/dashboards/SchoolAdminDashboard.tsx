import { useState } from "react";
import { apiPost, apiDelete } from "@/lib/api/client";
import { PAYMENT_ACTIONS } from "@/lib/payments/actions";
import { useAuth } from "@/hooks/use-auth";
import { useStudents } from "@/hooks/use-students";
import { useTeachers } from "@/hooks/use-teachers";
import { useClasses } from "@/hooks/use-classes";
import { useAnnouncements } from "@/hooks/use-announcements";
import { useInvoices, useFeeSchedules } from "@/hooks/use-payments";
import { useInvites } from "@/hooks/use-invites";
import { InviteCodePanel, type NewInvite } from "@/components/auth/InviteCodePanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  LogOut,
  LayoutDashboard,
  BookOpen,
  GraduationCap,
  Settings as SettingsIcon,
  BadgeCheck,
  Plus,
  Trash2,
  Loader2,
  School,
  UserPlus,
  Wallet,
  Megaphone,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BrandMark } from "@/components/BrandLogo";

const SECTIONS = [
  { id: "overview", label: "School Overview", icon: LayoutDashboard },
  { id: "students", label: "Students", icon: GraduationCap },
  { id: "teachers", label: "Teachers", icon: BookOpen },
  { id: "classes", label: "Classes", icon: School },
  { id: "invites", label: "Invites", icon: UserPlus },
  { id: "fees", label: "Fees & Invoices", icon: Wallet },
  { id: "announcements", label: "Announcements", icon: Megaphone },
  { id: "settings", label: "School Settings", icon: SettingsIcon },
] as const;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(iso: string): string {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTs(ts: number): string {
  if (!ts) return "--";
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatWhen(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatTs(ts);
}

function naira(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`;
}

const CURRICULUM_LABELS: Record<string, string> = {
  waec_neco: "WAEC/NECO",
  cambridge: "Cambridge",
  ib: "IB",
  american: "American",
};

function curriculumLabel(curriculum?: string): string {
  return curriculum ? CURRICULUM_LABELS[curriculum] ?? curriculum : "—";
}

function roleBadgeClass(role?: string): string {
  switch (role) {
    case "school_admin":
    case "admin":
      return "bg-blue-50 text-blue-700 border border-blue-100";
    case "registrar":
    case "bursar":
      return "bg-amber-50 text-amber-700 border border-amber-100";
    case "teacher":
      return "bg-green-50 text-green-700 border border-green-100";
    case "student":
      return "bg-yellow-50 text-yellow-700 border border-yellow-100";
    case "parent":
      return "bg-purple-50 text-purple-700 border border-purple-100";
    case "staff":
      return "bg-slate-50 text-slate-700 border border-slate-200";
    default:
      return "bg-slate-50 text-slate-400 border border-slate-100";
  }
}

function studentStatusBadgeClass(status: string): string {
  switch (status) {
    case "active":
      return "bg-green-50 text-green-700 border border-green-100";
    case "inactive":
      return "bg-red-50 text-red-700 border border-red-100";
    case "graduated":
      return "bg-blue-50 text-blue-700 border border-blue-100";
    default:
      return "bg-slate-50 text-slate-500 border border-slate-100";
  }
}

function invoiceStatusBadgeClass(status: string): string {
  switch (status) {
    case "paid":
      return "bg-green-50 text-green-700 border border-green-100";
    case "partial":
      return "bg-yellow-50 text-yellow-700 border border-yellow-100";
    case "pending":
      return "bg-orange-50 text-orange-700 border border-orange-100";
    case "cancelled":
      return "bg-slate-50 text-slate-500 border border-slate-100";
    default:
      return "bg-slate-50 text-slate-500 border border-slate-100";
  }
}

function inviteStatusBadgeClass(status: string): string {
  switch (status) {
    case "used":
      return "bg-green-50 text-green-700 border border-green-100";
    case "expired":
      return "bg-red-50 text-red-700 border border-red-100";
    default:
      return "bg-yellow-50 text-yellow-700 border border-yellow-100";
  }
}

function targetBadgeClass(target: string): string {
  switch (target) {
    case "all":
      return "bg-blue-50 text-blue-700 border border-blue-100";
    case "teachers":
      return "bg-green-50 text-green-700 border border-green-100";
    case "students":
      return "bg-yellow-50 text-yellow-700 border border-yellow-100";
    case "parents":
      return "bg-purple-50 text-purple-700 border border-purple-100";
    case "staff":
      return "bg-slate-50 text-slate-700 border border-slate-200";
    default:
      return "bg-slate-50 text-slate-500 border border-slate-100";
  }
}

export default function SchoolAdminDashboard() {
  const { user, signOut } = useAuth();
  const tenant = user?.schoolName
    ? { name: user.schoolName, curriculum: user.schoolCurriculum ?? undefined, domain: `/s/${user.schoolSlug}`, createdAt: 0 }
    : null;
  const router = useRouter();
  const [activeSection, setActiveSection] = useState("overview");

  const handleSignOut = async () => {
    await signOut();
    router.push("/");
  };

  return (
    <div className="min-h-screen bg-slate-50/80 text-slate-900 font-sans">
      <aside className="fixed left-0 top-0 h-full w-64 bg-white/90 backdrop-blur-xl border-r border-slate-100/50 z-50 flex flex-col">
        <div className="p-6 border-b border-slate-100/50">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9" />
            <div>
              <h1 className="font-extrabold text-lg tracking-[-0.02em] text-slate-900">
                Philos <span className="text-yellow-500">EduOS</span>
              </h1>
              <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-widest truncate max-w-[10rem]">
                {tenant?.name ?? "School Administration"}
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveSection(item.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                activeSection === item.id
                  ? "bg-slate-900 text-white shadow-md"
                  : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
              }`}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-100/50 space-y-3">
          <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50/80 border border-slate-100">
            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-sm font-bold text-slate-600 border border-slate-200">
              {user?.name
                ? user.name.split(" ").map((n) => n[0]).join("").slice(0, 2)
                : "AD"}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-slate-800 truncate">
                {user?.name || "Admin"}
              </p>
              <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                <BadgeCheck className="w-3 h-3 text-blue-600" /> School Admin
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-slate-500 hover:text-slate-900 hover:bg-slate-200/80 rounded-full"
              onClick={handleSignOut}
            >
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </aside>

      <main className="ml-64">
        <header className="bg-white/80 backdrop-blur-md border-b border-slate-100/50 px-8 py-4 flex items-center justify-between sticky top-0 z-40">
          <div>
            <h2 className="text-lg font-bold tracking-tight">
              {SECTIONS.find((s) => s.id === activeSection)?.label}
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              {tenant?.name ?? "Your school"}
            </p>
          </div>
        </header>

        <div className="p-8 max-w-[1400px]">
          {activeSection === "overview" && <OverviewSection tenant={tenant} />}
          {activeSection === "students" && <StudentsSection />}
          {activeSection === "teachers" && <TeachersSection onInvite={() => setActiveSection("invites")} />}
          {activeSection === "classes" && <ClassesSection />}
          {activeSection === "invites" && <InvitesSection />}
          {activeSection === "fees" && <FeesSection />}
          {activeSection === "announcements" && <AnnouncementsSection />}
          {activeSection === "settings" && <SettingsSection tenant={tenant} />}
        </div>
      </main>
    </div>
  );
}

function OverviewSection({ tenant }: { tenant: any }) {
  const { data: students } = useStudents();
  const { data: teachers } = useTeachers();
  const { data: classes } = useClasses();
  const { data: invoices } = useInvoices();

  const outstandingKobo = (invoices ?? []).reduce((acc: number, inv: any) => {
    if (inv.status === "pending" || inv.status === "partial") {
      return acc + Math.max(0, inv.amountKobo - inv.paidAmountKobo);
    }
    return acc;
  }, 0);

  const stats = [
    { label: "Students", value: String(students?.length ?? 0), change: "Enrolled", icon: GraduationCap, color: "bg-blue-50 text-blue-600" },
    { label: "Teachers", value: String(teachers?.length ?? 0), change: "Teaching staff", icon: BookOpen, color: "bg-green-50 text-green-600" },
    { label: "Classes", value: String(classes?.length ?? 0), change: "Active classes", icon: School, color: "bg-yellow-50 text-yellow-600" },
    { label: "Outstanding Fees", value: naira(outstandingKobo), change: "Pending + partial", icon: Wallet, color: "bg-slate-50 text-slate-600" },
  ];

  return (
    <div>
      <div className="mb-10">
        <h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">{tenant?.name ?? "Your school"}</h1>
        <p className="text-slate-500 font-medium text-lg">{tenant ? `Curriculum: ${curriculumLabel(tenant.curriculum)}` : "Loading school details\u2026"}</p>
      </div>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4 mb-10">
        {stats.map((stat, i) => (
          <Card key={i} className="border-0 shadow-sm bg-white/60 backdrop-blur-sm hover:shadow-md transition-all border-slate-100">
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
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 max-w-3xl">
        <CardHeader><CardTitle className="text-base font-bold text-slate-800">School Record</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Name</span><span className="font-bold text-slate-800">{tenant?.name ?? "\u2014"}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Curriculum</span><span className="font-bold text-slate-800">{curriculumLabel(tenant?.curriculum)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Created</span><span className="font-bold text-slate-800">{tenant ? formatTs(tenant.createdAt) : "\u2014"}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Sign-in page</span><span className="font-bold text-slate-800">{tenant?.domain ?? "\u2014"}</span></div>
        </CardContent>
      </Card>
    </div>
  );
}

function StudentsSection() {
  const { data: students, isLoading: studentsLoading, refetch: refetchStudents } = useStudents();
  const { data: classes } = useClasses();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [classId, setClassId] = useState<string | null>(null);
  const [studentId, setStudentId] = useState("");
  const [parentEmail, setParentEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const classNameById = (id: string) => (classes ?? []).find((c: any) => c.id === id)?.name ?? "\u2014";

  const handleAdd = async () => {
    if (!name.trim() || !classId || !studentId.trim()) { setError("Enter the student\u2019s name, class and student ID."); return; }
    setSubmitting(true); setError(null);
    try {
      await apiPost("/api/students", { name: name.trim(), classId, studentId: studentId.trim(), parentEmail: parentEmail.trim() || undefined, enrollmentDate: todayIso(), status: "active" });
      toast.success("Student added"); setName(""); setStudentId(""); setParentEmail(""); setClassId(null); setShowForm(false); refetchStudents();
    } catch (err) { const msg = err instanceof Error ? err.message : "Couldn\u2019t add that student."; setError(msg); toast.error(msg); } finally { setSubmitting(false); }
  };
  const handleDelete = async (id: string) => { try { await apiDelete("/api/students", { id }); toast.success("Student removed"); refetchStudents(); } catch (err) { toast.error(err instanceof Error ? err.message : "Failed to delete student"); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Students</h1><p className="text-slate-500 font-medium">Manage student records and enrollments.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}><Plus className="w-4 h-4" /> Add Student</Button>
      </div>
      {showForm && (
        <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
          <CardContent className="p-6">
            <h3 className="text-base font-bold text-slate-800 mb-4">Add New Student</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Full Name</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ada Obi" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Class</label>
                <select className="w-full p-3 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500" value={classId ?? ""} onChange={(e) => setClassId(e.target.value)}>
                  <option value="" disabled>Select a class\u2026</option>
                  {(classes ?? []).map((cls: any) => <option key={cls.id} value={cls.id}>{cls.name} - {cls.gradeLevel}</option>)}
                </select>
              </div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Student ID</label><Input value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="e.g. STU-2026-001" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Parent Email (optional)</label><Input type="email" value={parentEmail} onChange={(e) => setParentEmail(e.target.value)} placeholder="parent@example.com" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
            </div>
            {error && <p className="text-sm text-red-600 font-medium mt-3">{error}</p>}
            <Button onClick={handleAdd} disabled={submitting} className="mt-4 bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add Student
            </Button>
          </CardContent>
        </Card>
      )}
      {studentsLoading && <div className="animate-pulse text-slate-500 font-medium">Loading students\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Student</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">ID</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Class</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Enrolled</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Status</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(students ?? []).map((student: any) => (
                <tr key={student.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6"><div className="flex items-center gap-3"><div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-[11px] font-bold border border-slate-200">{student.name.split(" ").map((n: string) => n[0]).join("").slice(0, 2)}</div><span className="text-sm font-semibold text-slate-800">{student.name}</span></div></td>
                  <td className="p-4 text-sm text-slate-500 font-medium font-mono">{student.studentId}</td>
                  <td className="p-4 text-sm font-medium text-slate-700">{classNameById(student.classId)}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{formatDate(student.enrollmentDate)}</td>
                  <td className="p-4"><span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${studentStatusBadgeClass(student.status)}`}>{student.status}</span></td>
                  <td className="p-4 pr-6 text-right"><Button variant="ghost" size="icon" className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => handleDelete(student.id)}><Trash2 className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {(students ?? []).length === 0 && <tr><td colSpan={6} className="p-6 text-center text-sm text-slate-500 font-medium">No students yet. Add your first student to get started.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function TeachersSection({ onInvite }: { onInvite: () => void }) {
  const { data: teachers, isLoading: teachersLoading, refetch: refetchTeachers } = useTeachers();
  const handleDelete = async (id: string) => { try { await apiDelete("/api/teachers", { id }); toast.success("Teacher removed"); refetchTeachers(); } catch (err) { toast.error(err instanceof Error ? err.message : "Failed to delete teacher"); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Teachers</h1><p className="text-slate-500 font-medium">Manage teaching staff and their class assignments.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={onInvite}><UserPlus className="w-4 h-4" /> Invite a Teacher</Button>
      </div>
      {teachersLoading && <div className="animate-pulse text-slate-500 font-medium">Loading teachers\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Teacher</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Subject</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Department</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Classes</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Hired</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(teachers ?? []).map((teacher: any) => (
                <tr key={teacher.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6"><div className="flex items-center gap-3"><div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-[11px] font-bold border border-slate-200">{teacher.name.split(" ").map((n: string) => n[0]).join("").slice(0, 2)}</div><span className="text-sm font-semibold text-slate-800">{teacher.name}</span></div></td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{teacher.subject || "\u2014"}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{teacher.department || "\u2014"}</td>
                  <td className="p-4 text-sm font-medium text-slate-700">{teacher.classes.length}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{formatDate(teacher.hireDate)}</td>
                  <td className="p-4 pr-6 text-right"><Button variant="ghost" size="icon" className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => handleDelete(teacher.id)}><Trash2 className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {(teachers ?? []).length === 0 && <tr><td colSpan={6} className="p-6 text-center text-sm text-slate-500 font-medium">No teachers yet. Invite your first teacher to get started.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function ClassesSection() {
  const { data: classes, isLoading: classesLoading, refetch: refetchClasses } = useClasses();
  const { data: students } = useStudents();
  const { data: teachers } = useTeachers();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [room, setRoom] = useState("");
  const [capacity, setCapacity] = useState("");
  const [teacherId, setTeacherId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const teacherName = (userId?: string) => (teachers ?? []).find((t: any) => t.userId === userId)?.name ?? "\u2014";

  const handleAdd = async () => {
    const parsedCapacity = Number(capacity);
    if (!name.trim() || !gradeLevel.trim() || !capacity.trim() || Number.isNaN(parsedCapacity)) { setError("Enter a class name, grade level and capacity."); return; }
    setSubmitting(true); setError(null);
    try {
      await apiPost("/api/classes", { name: name.trim(), gradeLevel: gradeLevel.trim(), teacherId: teacherId ?? undefined, room: room.trim() || undefined, capacity: parsedCapacity });
      toast.success("Class added"); setName(""); setGradeLevel(""); setRoom(""); setCapacity(""); setTeacherId(null); setShowForm(false); refetchClasses();
    } catch (err) { const msg = err instanceof Error ? err.message : "Couldn\u2019t add that class."; setError(msg); toast.error(msg); } finally { setSubmitting(false); }
  };
  const handleDelete = async (id: string) => { try { await apiDelete("/api/classes", { id }); toast.success("Class removed"); refetchClasses(); } catch (err) { toast.error(err instanceof Error ? err.message : "Failed to delete class"); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Classes</h1><p className="text-slate-500 font-medium">Manage class groups, teachers and capacity.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}><Plus className="w-4 h-4" /> Add Class</Button>
      </div>
      {showForm && (
        <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
          <CardContent className="p-6">
            <h3 className="text-base font-bold text-slate-800 mb-4">Add New Class</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Class Name</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. SS1 Science" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Grade Level</label><Input value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} placeholder="e.g. Year 10 / SS1" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Class Teacher (optional)</label>
                <select className="w-full p-3 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500" value={teacherId ?? ""} onChange={(e) => setTeacherId(e.target.value)}>
                  <option value="">No class teacher</option>
                  {(teachers ?? []).map((t: any) => <option key={t.id} value={t.userId}>{t.name}</option>)}
                </select>
              </div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Room (optional)</label><Input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="e.g. Room 12" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Capacity</label><Input type="number" value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="e.g. 40" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
            </div>
            {error && <p className="text-sm text-red-600 font-medium mt-3">{error}</p>}
            <Button onClick={handleAdd} disabled={submitting} className="mt-4 bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add Class
            </Button>
          </CardContent>
        </Card>
      )}
      {classesLoading && <div className="animate-pulse text-slate-500 font-medium">Loading classes\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Class</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Grade Level</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Teacher</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Room</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Students</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(classes ?? []).map((cls: any) => (
                <tr key={cls.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6"><div className="flex items-center gap-3"><div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100"><School className="w-4 h-4" /></div><span className="text-sm font-semibold text-slate-800">{cls.name}</span></div></td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{cls.gradeLevel || "\u2014"}</td>
                  <td className="p-4 text-sm font-medium text-slate-700">{teacherName(cls.teacherId)}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{cls.room || "\u2014"}</td>
                  <td className="p-4 text-sm font-bold text-slate-700">{(students ?? []).filter((s: any) => s.classId === cls.id).length}</td>
                  <td className="p-4 pr-6 text-right"><Button variant="ghost" size="icon" className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => handleDelete(cls.id)}><Trash2 className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {(classes ?? []).length === 0 && <tr><td colSpan={6} className="p-6 text-center text-sm text-slate-500 font-medium">No classes yet. Add your first class to get started.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

const INVITE_ROLE_LABELS: Record<string, string> = {
  school_admin: "School admin",
  registrar: "Registrar",
  bursar: "Bursar",
  teacher: "Teacher",
  staff: "Staff",
  parent: "Parent",
};

function InvitesSection() {
  const { data: invites, isLoading: invitesLoading, refetch: refetchInvites } = useInvites();
  const { data: students } = useStudents();
  const [showForm, setShowForm] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("teacher");
  const [children, setChildren] = useState<Set<string>>(new Set());
  const [childFilter, setChildFilter] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastInvite, setLastInvite] = useState<NewInvite | null>(null);

  const studentLabel = (s: any) => `${s.firstName} ${s.lastName}${s.className ? ` · ${s.className}` : ""} (${s.admissionNo})`;
  const filtered = (students ?? []).filter((s: any) => studentLabel(s).toLowerCase().includes(childFilter.trim().toLowerCase()));
  const toggleChild = (id: string) => setChildren((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (role === "parent" && children.size === 0) { setError("Pick the parent's child or children."); return; }
    setSubmitting(true); setError(null);
    try {
      const res = await apiPost<NewInvite>("/api/invites", { email: email.trim(), role, studentIds: role === "parent" ? [...children] : undefined });
      setLastInvite(res); setEmail(""); setChildren(new Set()); setChildFilter(""); setShowForm(false);
      toast.success("Invite created"); refetchInvites();
    } catch (err) { const msg = err instanceof Error ? err.message : "Couldn't create invite."; setError(msg); toast.error(msg); } finally { setSubmitting(false); }
  };

  const handleRevoke = async (inviteId: string) => {
    try { await apiDelete("/api/invites", { id: inviteId }); toast.success("Invite withdrawn"); refetchInvites(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Failed to withdraw invite"); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Invites</h1><p className="text-slate-500 font-medium">Staff and parents join your school by invite. Codes work once and expire after 7 days.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}><Plus className="w-4 h-4" /> Create Invite</Button>
      </div>
      {lastInvite && <div className="mb-6"><InviteCodePanel invite={lastInvite} onDone={() => setLastInvite(null)} /></div>}
      {showForm && (
        <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
          <CardContent className="p-6">
            <h3 className="text-base font-bold text-slate-800 mb-4">Create New Invite</h3>
            <form onSubmit={handleCreate}>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block"><span className="text-sm font-bold text-slate-700 block mb-2">Email</span><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@example.com" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700 block mb-2">Role</span>
                  <select className="w-full p-3 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500" value={role} onChange={(e) => setRole(e.target.value)}>
                    {Object.entries(INVITE_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                {role === "parent" && (
                  <div className="md:col-span-2">
                    <span className="text-sm font-bold text-slate-700 block mb-2">Their children ({children.size} selected)</span>
                    <Input value={childFilter} onChange={(e) => setChildFilter(e.target.value)} placeholder="Search by name, class or admission number" className="mb-2 border-slate-200/60 bg-slate-50/50" />
                    <div className="p-3 border border-slate-200 rounded-xl bg-slate-50/50 max-h-48 overflow-y-auto space-y-2">
                      {filtered.length === 0 && <p className="text-sm text-slate-500 font-medium">No matching students.</p>}
                      {filtered.map((s: any) => <label key={s.id} className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer"><input type="checkbox" checked={children.has(s.id)} onChange={() => toggleChild(s.id)} className="rounded border-slate-300 text-blue-600 focus:ring-blue-500" />{studentLabel(s)}</label>)}
                    </div>
                  </div>
                )}
              </div>
              {role === "school_admin" && <p className="text-xs text-amber-700 font-medium mt-3">A school admin can do everything you can, including inviting and removing staff.</p>}
              {error && <p role="alert" className="text-sm text-red-600 font-medium mt-3">{error}</p>}
              <Button type="submit" disabled={submitting} className="mt-4 bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Create Invite
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {invitesLoading && <div className="animate-pulse text-slate-500 font-medium">Loading invites\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Email</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Role</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Status</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Invited by</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Expires</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(invites ?? []).map((invite) => (
                <tr key={invite.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6"><p className="text-sm font-semibold text-slate-800">{invite.email}</p>{invite.students.length > 0 && <p className="text-xs text-slate-500">Parent of {invite.students.map((s) => s.name).join(", ")}</p>}</td>
                  <td className="p-4"><span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${roleBadgeClass(invite.role)}`}>{INVITE_ROLE_LABELS[invite.role] ?? invite.role}</span></td>
                  <td className="p-4"><span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${inviteStatusBadgeClass(invite.status)}`}>{invite.status === "used" ? "joined" : invite.status}</span></td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{invite.invitedBy ?? "\u2014"}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{invite.status === "used" ? "\u2014" : formatDate(invite.expiresAt)}</td>
                  <td className="p-4 pr-6 text-right">
                    {invite.status !== "used" && <Button variant="ghost" size="icon" aria-label={`Withdraw invite for ${invite.email}`} className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => handleRevoke(invite.id)}><Trash2 className="w-4 h-4" /></Button>}
                  </td>
                </tr>
              ))}
              {(invites ?? []).length === 0 && !invitesLoading && <tr><td colSpan={6} className="p-6 text-center text-sm text-slate-500 font-medium">No invites yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function FeesSection() {
  const { data: feeSchedules, isLoading: feeSchedulesLoading, refetch: refetchFeeSchedules } = useFeeSchedules();
  const { data: invoices, refetch: refetchInvoices } = useInvoices();
  const { data: students } = useStudents();
  const { data: classes } = useClasses();
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [amountNaira, setAmountNaira] = useState("");
  const [term, setTerm] = useState("");
  const [dueDate, setDueDate] = useState(todayIso());
  const [classId, setClassId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [genClass, setGenClass] = useState<Record<string, string>>({});
  const [genResult, setGenResult] = useState<{ scheduleId: string; created: number } | null>(null);
  const studentName = (id: string) => (students ?? []).find((s: any) => s.id === id)?.name ?? "Unknown student";

  const handleCreate = async () => {
    const parsed = parseFloat(amountNaira);
    if (!title.trim() || !term.trim() || Number.isNaN(parsed) || parsed <= 0) { setError("Enter a title, term and a positive amount."); return; }
    setSubmitting(true); setError(null);
    try {
      await apiPost("/api/payments", { action: PAYMENT_ACTIONS.createFeeSchedule, title: title.trim(), amountKobo: Math.round(parsed * 100), term: term.trim(), dueDate, classId: classId ?? undefined });
      toast.success("Fee schedule created"); setTitle(""); setAmountNaira(""); setTerm(""); setDueDate(todayIso()); setClassId(null); setShowForm(false); refetchFeeSchedules();
    } catch (err) { const msg = err instanceof Error ? err.message : "Couldn't create fee schedule."; setError(msg); toast.error(msg); } finally { setSubmitting(false); }
  };

  const handleToggleActive = async (schedule: any) => {
    try { await apiPost("/api/payments", { action: PAYMENT_ACTIONS.updateFeeSchedule, id: schedule.id, active: !schedule.active }); toast.success("Fee schedule updated"); refetchFeeSchedules(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Couldn't update that fee schedule."); }
  };

  const handleGenerate = async (schedule: any) => {
    const chosen = genClass[schedule.id];
    try {
      const res = await apiPost("/api/payments", { action: PAYMENT_ACTIONS.generateInvoices, feeScheduleId: schedule.id, classId: chosen || undefined }) as Record<string, any>;
      setGenResult({ scheduleId: schedule.id, created: res.created }); refetchInvoices();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Couldn't generate invoices."); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Fees & Invoices</h1><p className="text-slate-500 font-medium">Create fee schedules, bill classes and track payments.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}><Plus className="w-4 h-4" /> Create Fee Schedule</Button>
      </div>
      {error && <p className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {showForm && (
        <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
          <CardContent className="p-6">
            <h3 className="text-base font-bold text-slate-800 mb-4">Create Fee Schedule</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Title</label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Term 1 Tuition" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Amount (₦)</label><Input type="number" value={amountNaira} onChange={(e) => setAmountNaira(e.target.value)} placeholder="e.g. 150000" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Term</label><Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="e.g. Term 1" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Due Date</label><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Class (optional)</label>
                <select className="w-full p-3 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500" value={classId ?? ""} onChange={(e) => setClassId(e.target.value)}>
                  <option value="">All classes</option>
                  {(classes ?? []).map((cls: any) => <option key={cls.id} value={cls.id}>{cls.name} - {cls.gradeLevel}</option>)}
                </select>
              </div>
            </div>
            <Button onClick={handleCreate} disabled={submitting} className="mt-4 bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create Fee Schedule
            </Button>
          </CardContent>
        </Card>
      )}
      {feeSchedulesLoading && <div className="animate-pulse text-slate-500 font-medium">Loading fee schedules\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
        <CardHeader><CardTitle className="text-base font-bold text-slate-800">Fee Schedules</CardTitle></CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Fee</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Amount</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Term</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Due</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Class</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Active</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6">Generate</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(feeSchedules ?? []).map((schedule: any) => (
                <tr key={schedule.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{schedule.title}</td>
                  <td className="p-4 text-sm font-bold text-slate-700">{naira(schedule.amountKobo)}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{schedule.term}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{formatDate(schedule.dueDate)}</td>
                  <td className="p-4 text-sm font-medium text-slate-700">{schedule.classId ? (classes ?? []).find((c: any) => c.id === schedule.classId)?.name ?? "\u2014" : "All classes"}</td>
                  <td className="p-4"><Switch checked={schedule.active} onCheckedChange={() => handleToggleActive(schedule)} /></td>
                  <td className="p-4 pr-6"><div className="flex items-center gap-2">
                    <select className="p-2 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500 text-sm font-medium text-slate-700" value={genClass[schedule.id] ?? ""} onChange={(e) => setGenClass((prev) => ({ ...prev, [schedule.id]: e.target.value }))}>
                      <option value="">All students</option>
                      {(classes ?? []).map((cls: any) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
                    </select>
                    <Button variant="outline" size="sm" className="border-slate-200 text-slate-600 hover:bg-slate-900 hover:text-white font-semibold rounded-xl" onClick={() => handleGenerate(schedule)}>Generate</Button>
                  </div></td>
                  <td className="p-4 pr-6 text-right"><Button variant="ghost" size="icon" className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={async () => { try { await apiDelete("/api/payments", { id: schedule.id }); toast.success("Fee schedule deleted"); refetchFeeSchedules(); } catch (err) { toast.error(err instanceof Error ? err.message : "Failed to delete"); } }}><Trash2 className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {(feeSchedules ?? []).length === 0 && <tr><td colSpan={8} className="p-6 text-center text-sm text-slate-500 font-medium">No fee schedules yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {genResult && <p className="p-4 pt-0 text-sm text-green-700 font-medium">Generated {genResult.created} invoice{genResult.created === 1 ? "" : "s"} for "{(feeSchedules ?? []).find((s: any) => s.id === genResult.scheduleId)?.title}".</p>}
      </Card>
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <CardHeader><CardTitle className="text-base font-bold text-slate-800">Invoices</CardTitle></CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr className="border-b border-slate-100 bg-slate-50/50">
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Student</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Fee</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Amount</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Paid</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4">Status</th>
              <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6">Due</th>
            </tr></thead>
            <tbody>
              {(invoices ?? []).map((invoice: any) => (
                <tr key={invoice.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{studentName(invoice.studentId)}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{invoice.title}</td>
                  <td className="p-4 text-sm font-bold text-slate-700">{naira(invoice.amountKobo)}</td>
                  <td className="p-4 text-sm text-slate-500 font-medium">{naira(invoice.paidAmountKobo)}</td>
                  <td className="p-4"><span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${invoiceStatusBadgeClass(invoice.status)}`}>{invoice.status}</span></td>
                  <td className="p-4 pr-6 text-sm text-slate-500 font-medium">{formatDate(invoice.dueDate)}</td>
                </tr>
              ))}
              {(invoices ?? []).length === 0 && <tr><td colSpan={6} className="p-6 text-center text-sm text-slate-500 font-medium">No invoices yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function AnnouncementsSection() {
  const { data: announcements, isLoading: announcementsLoading, refetch: refetchAnnouncements } = useAnnouncements();
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [target, setTarget] = useState<"all" | "teachers" | "students" | "parents" | "staff">("all");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    if (!title.trim() || !content.trim()) { setError("Announcements need a title and some content."); return; }
    setSubmitting(true); setError(null);
    try {
      await apiPost("/api/announcements", { title: title.trim(), content: content.trim(), target });
      toast.success("Announcement created"); setTitle(""); setContent(""); setTarget("all"); setShowForm(false); refetchAnnouncements();
    } catch (err) { const msg = err instanceof Error ? err.message : "Couldn't create announcement."; setError(msg); toast.error(msg); } finally { setSubmitting(false); }
  };
  const handleDelete = async (id: string) => { try { await apiDelete("/api/announcements", { id }); toast.success("Announcement deleted"); refetchAnnouncements(); } catch (err) { toast.error(err instanceof Error ? err.message : "Failed to delete"); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">Announcements</h1><p className="text-slate-500 font-medium">Share updates with the whole school or specific groups.</p></div>
        <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}><Plus className="w-4 h-4" /> Create Announcement</Button>
      </div>
      {showForm && (
        <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 mb-6">
          <CardContent className="p-6">
            <h3 className="text-base font-bold text-slate-800 mb-4">New Announcement</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Title</label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Mid-term break notice" className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
              <div><label className="text-sm font-bold text-slate-700 block mb-2">Audience</label>
                <select className="w-full p-3 border border-slate-200 rounded-xl bg-slate-50/50 focus:ring-blue-500 focus:border-blue-500" value={target} onChange={(e) => setTarget(e.target.value as any)}>
                  <option value="all">Everyone</option><option value="teachers">Teachers</option><option value="students">Students</option><option value="parents">Parents</option><option value="staff">Staff</option>
                </select>
              </div>
            </div>
            <div className="mt-4"><label className="text-sm font-bold text-slate-700 block mb-2">Content</label><Textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="Write the announcement\u2026" rows={4} className="border-slate-200/60 bg-slate-50/50 focus-visible:ring-blue-500" /></div>
            {error && <p className="text-sm text-red-600 font-medium mt-3">{error}</p>}
            <Button onClick={handleCreate} disabled={submitting} className="mt-4 bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Megaphone className="w-4 h-4" />} Create Announcement
            </Button>
          </CardContent>
        </Card>
      )}
      {announcementsLoading && <div className="animate-pulse text-slate-500 font-medium">Loading announcements\u2026</div>}
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100">
        <CardContent className="p-6 space-y-4">
          {(announcements ?? []).length === 0 && <p className="text-sm text-slate-500 font-medium">No announcements yet.</p>}
          {(announcements ?? []).map((announcement: any) => (
            <div key={announcement.id} className="p-4 rounded-xl border border-slate-100 bg-slate-50/50">
              <div className="flex items-center justify-between mb-2 gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-800">{announcement.title}</span>
                  <span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${targetBadgeClass(announcement.target)}`}>{announcement.target}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 font-medium">{formatWhen(announcement.createdAt)}</span>
                  <Button variant="ghost" size="icon" className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => handleDelete(announcement.id)}><Trash2 className="w-4 h-4" /></Button>
                </div>
              </div>
              <p className="text-sm text-slate-600 font-medium leading-relaxed">{announcement.content}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function SettingsSection({ tenant }: { tenant: any }) {
  return (
    <div>
      <div className="mb-8"><h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">School Settings</h1><p className="text-slate-500 font-medium">View your school's configuration.</p></div>
      <Card className="border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 max-w-3xl">
        <CardHeader><CardTitle className="text-base font-bold text-slate-800">School Profile</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Name</span><span className="font-bold text-slate-800">{tenant?.name ?? "\u2014"}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Curriculum</span><span className="font-bold text-slate-800">{curriculumLabel(tenant?.curriculum)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Sign-in page</span><span className="font-bold text-slate-800">{tenant?.domain ?? "\u2014"}</span></div>
          <div className="flex justify-between"><span className="text-slate-500 font-medium">Created</span><span className="font-bold text-slate-800">{tenant ? formatTs(tenant.createdAt) : "\u2014"}</span></div>
          <p className="pt-3 text-sm text-slate-500 font-medium leading-relaxed">Editable school configuration (logo, domain, term dates) arrives with the settings milestone.</p>
        </CardContent>
      </Card>
    </div>
  );
}
