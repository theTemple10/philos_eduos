"use client";

/** The school admin's staff list: change roles, suspend, reactivate, remove (PATCH /api/staff). */
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useApi } from "@/hooks/use-api";
import { apiPatch } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge, Loading, Panel, ROLE_LABELS, SectionHeader, Select, Table, attempt, formatDate } from "./kit";

type Staff = {
  id: string;
  userId: string;
  name: string | null;
  email: string;
  role: string;
  status: "active" | "suspended" | "left";
  since: string;
  assignments: number;
  formClasses: number;
};

const STAFF_ROLES = ["school_admin", "registrar", "bursar", "teacher", "staff"];

export default function StaffSection({ onInvite }: { onInvite: () => void }) {
  const { user } = useAuth();
  const [includeLeft, setIncludeLeft] = useState(false);
  const { data: staff, isLoading, error, refetch } = useApi<Staff[]>("/api/staff", includeLeft ? { includeLeft: "true" } : undefined);
  const [busy, setBusy] = useState<string | null>(null);

  const change = async (member: Staff, patch: { role?: string; status?: Staff["status"] }, message: string, warning?: string) => {
    if (warning && !window.confirm(warning)) return;
    setBusy(member.id);
    await attempt(() => apiPatch("/api/staff", { id: member.id, ...patch }), message, refetch);
    setBusy(null);
  };

  const teachingLoss = (m: Staff) =>
    m.role === "teacher" && (m.assignments > 0 || m.formClasses > 0)
      ? ` Their ${m.assignments} teaching assignment(s) and ${m.formClasses} form class(es) will be cleared.`
      : "";

  return (
    <div>
      <SectionHeader
        title="Staff"
        intro="Everyone who works at your school. New people join by invite; here you change what they do or end their access."
        action={
          <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={onInvite}>
            <UserPlus className="w-4 h-4" /> Invite staff
          </Button>
        }
      />
      <label className="flex items-center gap-2 text-sm font-medium text-slate-600 mb-4">
        <Switch checked={includeLeft} onCheckedChange={setIncludeLeft} /> Show people who have left
      </label>
      {isLoading && !staff && <Loading what="staff" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table head={["Name", "Role", "Status", "Since", ""]} empty={staff && staff.length === 0 ? "No staff yet." : undefined}>
          {(staff ?? []).map((m) => {
            const isYou = m.userId === user?.id;
            const who = m.name || m.email;
            return (
              <tr key={m.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                <td className="p-4 pl-6">
                  <p className="text-sm font-semibold text-slate-800">
                    {who}
                    {isYou && <span className="ml-2 text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded-full uppercase tracking-wider">You</span>}
                  </p>
                  {m.name && <p className="text-xs text-slate-500">{m.email}</p>}
                </td>
                <td className="p-4 min-w-[11rem]">
                  {isYou || m.status === "left" ? (
                    <span className="text-sm font-medium text-slate-700">{ROLE_LABELS[m.role]}</span>
                  ) : (
                    <Select
                      aria-label={`Role for ${who}`}
                      value={m.role}
                      disabled={busy === m.id}
                      onChange={(e) =>
                        change(
                          m,
                          { role: e.target.value },
                          `${who} is now ${ROLE_LABELS[e.target.value].toLowerCase()}`,
                          `Make ${who} ${ROLE_LABELS[e.target.value].toLowerCase()}?${teachingLoss(m)}`,
                        )
                      }
                    >
                      {STAFF_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  )}
                  {m.role === "teacher" && m.status !== "left" && (
                    <p className="text-xs text-slate-500 mt-1">
                      {m.assignments} assignment{m.assignments === 1 ? "" : "s"}
                      {m.formClasses > 0 ? `, form teacher of ${m.formClasses}` : ""}
                    </p>
                  )}
                </td>
                <td className="p-4">
                  <Badge tone={m.status === "active" ? "green" : m.status === "suspended" ? "amber" : "slate"}>{m.status}</Badge>
                </td>
                <td className="p-4 text-sm text-slate-500 font-medium">{formatDate(m.since)}</td>
                <td className="p-4 pr-6">
                  {isYou ? (
                    <span className="text-xs text-slate-400 font-medium">Another admin can change your access.</span>
                  ) : (
                    <div className="flex justify-end gap-2">
                      {m.status === "active" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === m.id}
                          className="text-amber-700 hover:bg-amber-50 rounded-xl font-semibold"
                          onClick={() => change(m, { status: "suspended" }, `${who} suspended`, `Suspend ${who}? They can't sign in until you reactivate them. Their classes are kept.`)}
                        >
                          Suspend
                        </Button>
                      )}
                      {m.status !== "active" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === m.id}
                          className="text-green-700 hover:bg-green-50 rounded-xl font-semibold"
                          onClick={() => change(m, { status: "active" }, `${who} reactivated`)}
                        >
                          Reactivate
                        </Button>
                      )}
                      {m.status !== "left" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === m.id}
                          className="text-red-600 hover:bg-red-50 rounded-xl font-semibold"
                          onClick={() => change(m, { status: "left" }, `${who} removed`, `Remove ${who} from the school? They lose access now.${teachingLoss(m)} Their past work stays on record.`)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </div>
  );
}
