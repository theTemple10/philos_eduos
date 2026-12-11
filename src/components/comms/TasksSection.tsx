"use client";

/**
 * Staff tasks (#15). With `manage` (school admin) it lists every task in
 * the school and can create, reassign and delete them; otherwise it lists
 * the tasks assigned to the signed-in person, who can only move them
 * along (src/lib/school/tasks.ts).
 */
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CardContent } from "@/components/ui/card";
import { Badge, ErrorText, Field, Loading, Panel, ROLE_LABELS, SectionHeader, Select, Table, attempt, formatDate } from "@/components/school-admin/kit";
import { todayLocal } from "@/components/teacher/use-teaching";

export type Task = {
  id: string;
  title: string;
  description: string | null;
  priority: "low" | "medium" | "high";
  status: "todo" | "in_progress" | "completed";
  dueOn: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  createdAt: string;
};

type StaffMember = { userId: string; name: string | null; email: string; role: string; status: string };

export const STATUS_LABELS: Record<Task["status"], string> = { todo: "To do", in_progress: "In progress", completed: "Done" };
const PRIORITY_TONES = { low: "slate", medium: "blue", high: "red" } as const;

export const isTaskOverdue = (t: Task, today: string) => t.status !== "completed" && t.dueOn !== null && t.dueOn < today;

export default function TasksSection({ manage = false }: { manage?: boolean }) {
  const { data: tasks, isLoading, error, refetch } = useApi<Task[]>("/api/tasks");
  const { data: staff } = useApi<StaffMember[]>(manage ? "/api/staff" : null);
  const [today] = useState(todayLocal);
  const [composing, setComposing] = useState(false);
  const assignable = (staff ?? []).filter((s) => s.status === "active");

  const change = (t: Task, changes: Partial<Pick<Task, "status" | "assignedTo">>, message: string) =>
    attempt(() => apiPatch("/api/tasks", { id: t.id, ...changes }), message, refetch);

  const remove = (t: Task) => {
    if (!window.confirm(`Delete the task "${t.title}"?`)) return;
    attempt(() => apiDelete("/api/tasks", { id: t.id }), "Task deleted", refetch);
  };

  const head = manage ? ["Task", "Assigned to", "Priority", "Due", "Status", ""] : ["Task", "Priority", "Due", "Status"];

  return (
    <div>
      <SectionHeader
        title={manage ? "Tasks" : "My tasks"}
        intro={manage ? "Give staff work to do and follow it through." : "Work the school has asked you to do. Update the status as you go."}
        action={
          manage && !composing ? (
            <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setComposing(true)}>
              <Plus className="w-4 h-4" /> New task
            </Button>
          ) : undefined
        }
      />
      {manage && composing && (
        <NewTask
          staff={assignable}
          onDone={(created) => {
            setComposing(false);
            if (created) refetch();
          }}
        />
      )}
      {isLoading && !tasks && <Loading what="tasks" />}
      <ErrorText>{error}</ErrorText>
      <Panel>
        <Table head={head} empty={tasks?.length === 0 ? (manage ? "No tasks yet." : "Nothing assigned to you.") : undefined}>
          {tasks?.map((t) => (
            <tr key={t.id} className="border-b border-slate-50 last:border-0 align-top">
              <td className="p-4 pl-6">
                <p className="text-sm font-bold text-slate-800">{t.title}</p>
                {t.description && <p className="text-xs text-slate-500 font-medium mt-1 whitespace-pre-line max-w-md">{t.description}</p>}
              </td>
              {manage && (
                <td className="p-4">
                  <Select
                    aria-label={`Assign ${t.title}`}
                    value={t.assignedTo ?? ""}
                    onChange={(e) => change(t, { assignedTo: e.target.value || null }, "Task reassigned")}
                    className="min-w-[11rem]"
                  >
                    <option value="">Unassigned</option>
                    {t.assignedTo && !assignable.some((s) => s.userId === t.assignedTo) && (
                      <option value={t.assignedTo}>{t.assigneeName ?? "Former staff"}</option>
                    )}
                    {assignable.map((s) => (
                      <option key={s.userId} value={s.userId}>
                        {s.name ?? s.email}
                      </option>
                    ))}
                  </Select>
                </td>
              )}
              <td className="p-4">
                <Badge tone={PRIORITY_TONES[t.priority]}>{t.priority}</Badge>
              </td>
              <td className="p-4 text-sm font-medium whitespace-nowrap">
                <span className={isTaskOverdue(t, today) ? "text-red-600 font-bold" : "text-slate-600"}>{formatDate(t.dueOn)}</span>
                {isTaskOverdue(t, today) && <span className="block text-[11px] text-red-600 font-bold uppercase tracking-wider">Overdue</span>}
              </td>
              <td className="p-4">
                <Select
                  aria-label={`Status of ${t.title}`}
                  value={t.status}
                  onChange={(e) => change(t, { status: e.target.value as Task["status"] }, "Task updated")}
                  className="min-w-[9rem]"
                >
                  {(Object.keys(STATUS_LABELS) as Task["status"][]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </td>
              {manage && (
                <td className="p-4 pr-6 text-right">
                  <Button variant="ghost" size="icon" aria-label={`Delete ${t.title}`} className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full" onClick={() => remove(t)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

function NewTask({ staff, onDone }: { staff: StaffMember[]; onDone: (created: boolean) => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("medium");
  const [dueOn, setDueOn] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) return setProblem("Give the task a title.");
    setProblem(null);
    setBusy(true);
    const created = await attempt(
      () =>
        apiPost("/api/tasks", {
          title: title.trim(),
          description: description.trim() || null,
          priority,
          dueOn: dueOn || null,
          assignedTo: assignedTo || null,
        }),
      "Task created",
    );
    setBusy(false);
    if (created) onDone(true);
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6 space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title">
            <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Repaint the JSS 2 classroom" className="border-slate-200/60 bg-slate-50/50" />
          </Field>
          <Field label="Assign to">
            <Select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Nobody yet</option>
              {staff.map((s) => (
                <option key={s.userId} value={s.userId}>
                  {s.name ?? s.email} · {ROLE_LABELS[s.role] ?? s.role}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={priority} onChange={(e) => setPriority(e.target.value as Task["priority"])}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </Select>
          </Field>
          <Field label="Due" hint="Optional">
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className="border-slate-200/60 bg-slate-50/50" />
          </Field>
        </div>
        <Field label="Details" hint="Optional">
          <Textarea value={description} maxLength={2000} rows={3} onChange={(e) => setDescription(e.target.value)} className="border-slate-200/60 bg-slate-50/50" />
        </Field>
        <ErrorText>{problem}</ErrorText>
        <div className="flex gap-2">
          <Button onClick={submit} disabled={busy} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create task
          </Button>
          <Button variant="ghost" onClick={() => onDone(false)} disabled={busy} className="rounded-xl font-semibold">
            Cancel
          </Button>
        </div>
      </CardContent>
    </Panel>
  );
}
