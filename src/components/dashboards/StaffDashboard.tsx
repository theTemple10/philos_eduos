"use client";

/**
 * The dashboard for non-teaching staff (#15): their tasks, the school's
 * announcements (they may post school-wide) and messages.
 */
import { useState } from "react";
import { Bell, ClipboardCheck, LayoutDashboard, MessageSquare, Package, Wrench } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import AnnouncementsSection, { type Announcement } from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import TasksSection, { STATUS_LABELS, isTaskOverdue, type Task } from "@/components/comms/TasksSection";
import { Badge, Panel, SectionHeader, formatDate } from "@/components/school-admin/kit";
import { todayLocal } from "@/components/teacher/use-teaching";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "tasks", label: "My tasks", icon: ClipboardCheck },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
  { id: "inventory", label: "Inventory", icon: Package },
  { id: "maintenance", label: "Maintenance", icon: Wrench },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export default function StaffDashboard() {
  const [active, setActive] = useState<SectionId>("overview");

  return (
    <DashboardShell sections={SECTIONS} active={active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Staff">
      {active === "overview" && <Overview go={setActive} />}
      {active === "tasks" && <TasksSection />}
      {active === "announcements" && <AnnouncementsSection post="school" />}
      {active === "messages" && <MessagesSection />}
      {active === "inventory" && <Placeholder title="Inventory" message="Inventory tracking isn't part of this milestone yet. Ask your school admin for details." />}
      {active === "maintenance" && <Placeholder title="Maintenance" message="Maintenance requests aren't part of this milestone yet. Ask your school admin for details." />}
    </DashboardShell>
  );
}

function Placeholder({ title, message }: { title: string; message: string }) {
  return (
    <div>
      <SectionHeader title={title} intro="Coming later." />
      <Panel>
        <CardContent className="p-10 text-center">
          <p className="text-slate-500 font-medium max-w-md mx-auto">{message}</p>
        </CardContent>
      </Panel>
    </div>
  );
}

function Overview({ go }: { go: (id: SectionId) => void }) {
  const { user } = useAuth();
  const { data: tasks } = useApi<Task[]>("/api/tasks");
  const { data: announcements } = useApi<Announcement[]>("/api/announcements");
  const { data: unread } = useApi<{ count: number }>("/api/messages", { unreadCount: "true" });
  const [today] = useState(todayLocal);

  const open = tasks?.filter((t) => t.status !== "completed");
  const count = (n: number | undefined) => (n === undefined ? "…" : String(n));
  const cards: { label: string; value: string; note: string; section: SectionId }[] = [
    { label: "Open tasks", value: count(open?.length), note: "Assigned to you", section: "tasks" },
    { label: "Overdue", value: count(open?.filter((t) => isTaskOverdue(t, today)).length), note: "Past their due date", section: "tasks" },
    { label: "Unread messages", value: count(unread?.count), note: "In your inbox", section: "messages" },
    { label: "Announcements", value: count(announcements?.length), note: "From the school", section: "announcements" },
  ];

  return (
    <div>
      <SectionHeader title={`Welcome${user?.name ? `, ${user.name.split(" ")[0]}` : ""}`} intro="Your tasks and the latest from your school." />
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4 mb-10">
        {cards.map((c) => (
          <Panel key={c.label} className="hover:shadow-md transition-all">
            <CardContent className="p-6">
              <p className="text-sm font-semibold text-slate-500">{c.label}</p>
              <p className="text-3xl font-extrabold text-slate-800 mt-2">{c.value}</p>
              <Button variant="link" className="px-0 h-auto mt-2 text-xs font-bold text-slate-500" onClick={() => go(c.section)}>
                {c.note} →
              </Button>
            </CardContent>
          </Panel>
        ))}
      </div>
      <Panel>
        <CardContent className="p-6 space-y-3">
          <h3 className="text-base font-bold text-slate-800">Next up</h3>
          {open?.length === 0 && <p className="text-sm text-slate-500 font-medium">Nothing assigned to you right now.</p>}
          {open?.slice(0, 5).map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50/80 border border-slate-100">
              <div>
                <p className="text-sm font-bold text-slate-800">{t.title}</p>
                {t.dueOn && (
                  <p className={`text-xs font-medium ${isTaskOverdue(t, today) ? "text-red-600" : "text-slate-500"}`}>Due {formatDate(t.dueOn)}</p>
                )}
              </div>
              <Badge tone={t.status === "in_progress" ? "blue" : "amber"}>{STATUS_LABELS[t.status]}</Badge>
            </div>
          ))}
        </CardContent>
      </Panel>
    </div>
  );
}
