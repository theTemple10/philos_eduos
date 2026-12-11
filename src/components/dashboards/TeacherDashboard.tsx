"use client";

/**
 * The teacher's dashboard (M2 step 5): their classes and subjects, the
 * class register, score sheets by assessment component, report comments
 * and study materials. Reach is the
 * teacher's "assigned" scope: classes they teach a subject in, and their
 * form class (src/lib/auth/permissions.ts).
 */
import { useState } from "react";
import { Bell, BookOpen, ClipboardCheck, FileText, GraduationCap, KeyRound, LayoutDashboard, ListTodo, MessageSquare, MessageSquareText } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import ScoresSection from "@/components/teacher/ScoresSection";
import AttendanceSection from "@/components/teacher/AttendanceSection";
import CommentsSection from "@/components/teacher/CommentsSection";
import MaterialsSection from "@/components/teacher/MaterialsSection";
import StudentLoginsSection from "@/components/school-admin/StudentLoginsSection";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import TasksSection from "@/components/comms/TasksSection";
import { todayLocal, useTeaching } from "@/components/teacher/use-teaching";
import { Badge, Loading, Panel, SectionHeader } from "@/components/school-admin/kit";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "attendance", label: "Attendance", icon: ClipboardCheck },
  { id: "scores", label: "Score sheets", icon: GraduationCap },
  { id: "comments", label: "Report comments", icon: MessageSquareText },
  { id: "materials", label: "Study materials", icon: FileText },
  { id: "logins", label: "Student logins", icon: KeyRound },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
  { id: "tasks", label: "My tasks", icon: ListTodo },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export default function TeacherDashboard() {
  const [active, setActive] = useState<SectionId>("overview");
  const [registerClass, setRegisterClass] = useState<string | undefined>();
  const openRegister = (classId: string) => { setRegisterClass(classId); setActive("attendance"); };

  return (
    <DashboardShell sections={SECTIONS} active={active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Teacher">
      {active === "overview" && <Overview openRegister={openRegister} openScores={() => setActive("scores")} />}
      {active === "attendance" && <AttendanceSection initialClassId={registerClass} />}
      {active === "scores" && <ScoresSection />}
      {active === "comments" && <CommentsSection />}
      {active === "materials" && <MaterialsSection />}
      {active === "logins" && <StudentLoginsSection canIssue={false} />}
      {active === "announcements" && <AnnouncementsSection post="class" />}
      {active === "messages" && <MessagesSection />}
      {active === "tasks" && <TasksSection />}
    </DashboardShell>
  );
}

type RegisterRow = { classId: string; status: string | null };

function Overview({ openRegister, openScores }: { openRegister: (classId: string) => void; openScores: () => void }) {
  const { me, isLoading, classes, currentTerm } = useTeaching();
  const [today] = useState(todayLocal);
  const { data: todays } = useApi<RegisterRow[]>(classes.length > 0 ? "/api/attendance" : null, { date: today });

  const registerState = (classId: string) => {
    const rows = (todays ?? []).filter((r) => r.classId === classId);
    const marked = rows.filter((r) => r.status).length;
    return { total: rows.length, marked };
  };

  return (
    <div>
      <SectionHeader
        title={me?.name ? `Welcome, ${me.name.split(" ")[0]}` : "Your classes"}
        intro={currentTerm ? `${currentTerm.label}.` : "Your school hasn't set the current term yet."}
      />
      {isLoading && !me && <Loading what="your classes" />}
      {me && classes.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">You haven&apos;t been given a class or subject yet. Your school admin assigns them.</CardContent></Panel>
      )}

      {classes.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel>
            <CardContent className="p-6">
              <h3 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2"><ClipboardCheck className="w-4 h-4" /> Today&apos;s register</h3>
              <ul className="space-y-3">
                {classes.map((c) => {
                  const { total, marked } = registerState(c.id);
                  const done = total > 0 && marked === total;
                  return (
                    <li key={c.id} className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">{c.name} {c.form && <Badge tone="blue">form class</Badge>}</p>
                        <p className="text-xs text-slate-500 font-medium">
                          {todays === null ? "…" : total === 0 ? "No students this session" : done ? `All ${total} marked` : `${marked} of ${total} marked`}
                        </p>
                      </div>
                      <Button variant={done ? "ghost" : "outline"} size="sm" className="rounded-lg" onClick={() => openRegister(c.id)}>
                        {done ? "View" : "Take register"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Panel>

          <Panel>
            <CardContent className="p-6">
              <h3 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2"><BookOpen className="w-4 h-4" /> What you teach</h3>
              {me && me.assignments.length === 0 ? (
                <p className="text-sm text-slate-500 font-medium">No subjects yet. Your school admin assigns them.</p>
              ) : (
                <ul className="space-y-2">
                  {me?.assignments.map((a) => (
                    <li key={`${a.classId}:${a.subjectId}`} className="text-sm font-medium text-slate-700">
                      <span className="font-semibold text-slate-800">{a.subjectName}</span> · {a.className}
                    </li>
                  ))}
                </ul>
              )}
              {me && me.assignments.length > 0 && (
                <Button variant="outline" size="sm" className="rounded-lg mt-4" onClick={openScores}>Open score sheets</Button>
              )}
            </CardContent>
          </Panel>
        </div>
      )}
    </div>
  );
}
