"use client";

/**
 * The bursar's dashboard (M2 step 5): fee schedules, invoices and
 * payments. Permissions: fees:manage, invoices:read, payments:read,
 * students:read (see src/lib/auth/permissions.ts).
 */
import { useState } from "react";
import { Bell, CreditCard, FileText, LayoutDashboard, ListTodo, MessageSquare, Wallet } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { CardContent } from "@/components/ui/card";
import DashboardShell from "./DashboardShell";
import FeeSchedulesSection from "@/components/finance/FeeSchedulesSection";
import InvoicesSection from "@/components/finance/InvoicesSection";
import PaymentsSection from "@/components/finance/PaymentsSection";
import { isOverdue, naira, owed, type Invoice, type Payment } from "@/components/finance/money";
import { Panel, SectionHeader } from "@/components/school-admin/kit";
import AnnouncementsSection from "@/components/comms/AnnouncementsSection";
import MessagesSection from "@/components/comms/MessagesSection";
import TasksSection from "@/components/comms/TasksSection";

const SECTIONS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "schedules", label: "Fee schedules", icon: Wallet },
  { id: "announcements", label: "Announcements", icon: Bell },
  { id: "messages", label: "Messages", icon: MessageSquare },
  { id: "tasks", label: "My tasks", icon: ListTodo },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export default function BursarDashboard() {
  const [active, setActive] = useState<SectionId>("overview");
  return (
    <DashboardShell sections={SECTIONS} active={active} onSelect={(id) => setActive(id as SectionId)} roleLabel="Bursar">
      {active === "overview" && <Overview go={setActive} />}
      {active === "invoices" && <InvoicesSection />}
      {active === "payments" && <PaymentsSection />}
      {active === "schedules" && <FeeSchedulesSection />}
      {active === "announcements" && <AnnouncementsSection />}
      {active === "messages" && <MessagesSection />}
      {active === "tasks" && <TasksSection />}
    </DashboardShell>
  );
}

function Overview({ go }: { go: (id: SectionId) => void }) {
  const { data: invoices } = useApi<Invoice[]>("/api/payments", { section: "invoices" });
  const { data: payments } = useApi<Payment[]>("/api/payments");
  const [weekAgo] = useState(() => Date.now() - 7 * 24 * 60 * 60 * 1000);

  const live = (invoices ?? []).filter((i) => i.status !== "cancelled");
  const outstanding = live.reduce((n, i) => n + owed(i), 0);
  const overdue = live.filter(isOverdue);
  const thisWeek = (payments ?? []).filter((p) => p.status === "completed" && new Date(p.createdAt).getTime() >= weekAgo);
  const review = (payments ?? []).filter((p) => p.status === "needs_review").length;
  const loading = !invoices || !payments;
  const show = (value: string) => (loading ? "…" : value);

  const cards: { label: string; value: string; note: string; section: SectionId; warn?: boolean }[] = [
    { label: "Still owed", value: show(naira(outstanding)), note: `Across ${live.filter((i) => owed(i) > 0).length} invoices`, section: "invoices" },
    { label: "Overdue", value: show(String(overdue.length)), note: `${naira(overdue.reduce((n, i) => n + owed(i), 0))} past the due date`, section: "invoices", warn: overdue.length > 0 },
    { label: "Received this week", value: show(naira(thisWeek.reduce((n, p) => n + p.amountKobo, 0))), note: `${thisWeek.length} payments`, section: "payments" },
    { label: "Needs review", value: show(String(review)), note: "Paystack payments to check", section: "payments", warn: review > 0 },
  ];

  return (
    <div>
      <SectionHeader title="Bursary" intro="Fees, invoices and payments for your school." />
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
