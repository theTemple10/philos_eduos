"use client";

/**
 * Invites (/api/invites). The school admin invites staff and parents; the
 * registrar invites parents. `roles` lists what this screen offers; the
 * server enforces the same rule and lists only invites the caller may issue.
 */
import { useState } from "react";
import { Loader2, Plus, Trash2, UserPlus } from "lucide-react";
import { useInvites } from "@/hooks/use-invites";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPost } from "@/lib/api/client";
import { InviteCodePanel, type NewInvite } from "@/components/auth/InviteCodePanel";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, ErrorText, Field, Loading, Panel, ROLE_LABELS, SectionHeader, Select, Table, attempt, formatDate, studentName, type StudentRow } from "./kit";

const STATUS_TONE = { pending: "blue", used: "green", expired: "slate" } as const;

export default function InvitesSection({ roles }: { roles: string[] }) {
  const { data: invites, isLoading, error, refetch } = useInvites();
  const parentsOnly = roles.length === 1 && roles[0] === "parent";
  const [showForm, setShowForm] = useState(false);
  const [lastInvite, setLastInvite] = useState<NewInvite | null>(null);

  return (
    <div>
      <SectionHeader
        title={parentsOnly ? "Parent invites" : "Invites"}
        intro={`${parentsOnly ? "Parents" : "Staff and parents"} join your school by invite. A parent invite names their children, so they see only those records. Codes work once and expire after 7 days.`}
        action={
          <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}>
            <Plus className="w-4 h-4" /> {parentsOnly ? "Invite a parent" : "Create invite"}
          </Button>
        }
      />
      {lastInvite && <div className="mb-6"><InviteCodePanel invite={lastInvite} onDone={() => setLastInvite(null)} /></div>}
      {showForm && (
        <InviteForm
          roles={roles}
          onCreated={(invite) => { setLastInvite(invite); setShowForm(false); refetch(); }}
        />
      )}
      {isLoading && invites.length === 0 && <Loading what="invites" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table head={["Email", "Role", "Status", "Invited by", "Expires", ""]} empty={!isLoading && invites.length === 0 ? "No invites yet." : undefined}>
          {invites.map((invite) => (
            <tr key={invite.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
              <td className="p-4 pl-6">
                <p className="text-sm font-semibold text-slate-800">{invite.email}</p>
                {invite.students.length > 0 && <p className="text-xs text-slate-500">Parent of {invite.students.map((s) => s.name).join(", ")}</p>}
              </td>
              <td className="p-4"><Badge>{ROLE_LABELS[invite.role] ?? invite.role}</Badge></td>
              <td className="p-4"><Badge tone={STATUS_TONE[invite.status]}>{invite.status === "used" ? "joined" : invite.status}</Badge></td>
              <td className="p-4 text-sm text-slate-500 font-medium">{invite.invitedBy ?? "—"}</td>
              <td className="p-4 text-sm text-slate-500 font-medium">{invite.status === "used" ? "—" : formatDate(invite.expiresAt)}</td>
              <td className="p-4 pr-6 text-right">
                {invite.status !== "used" && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Withdraw invite for ${invite.email}`}
                    className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                    onClick={() => attempt(() => apiDelete("/api/invites", { id: invite.id }), "Invite withdrawn", refetch)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

function InviteForm({ roles, onCreated }: { roles: string[]; onCreated: (invite: NewInvite) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[0]);
  const [children, setChildren] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: students } = useApi<StudentRow[]>(role === "parent" ? "/api/students" : null);

  const label = (s: StudentRow) => `${studentName(s)}${s.className ? ` · ${s.className}` : ""} (${s.admissionNo})`;
  const shown = (students ?? []).filter((s) => s.status === "active" && label(s).toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (id: string) =>
    setChildren((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (role === "parent" && children.size === 0) { setError("Choose the parent's child or children."); return; }
    setSubmitting(true);
    setError(null);
    try {
      const invite = await apiPost<NewInvite>("/api/invites", { email: email.trim(), role, studentIds: role === "parent" ? [...children] : undefined });
      onCreated(invite);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the invite.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@example.com" /></Field>
          {roles.length > 1 && (
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value)}>
                {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r] ?? r}</option>)}
              </Select>
            </Field>
          )}
          {role === "parent" && (
            <div className="md:col-span-2">
              <span className="text-sm font-bold text-slate-700 block mb-2">Their children ({children.size} chosen)</span>
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search by name, class or admission number" className="mb-2" aria-label="Search students" />
              <div className="p-3 border border-slate-200 rounded-xl bg-slate-50/50 max-h-48 overflow-y-auto space-y-2">
                {shown.length === 0 && <p className="text-sm text-slate-500 font-medium">No matching students.</p>}
                {shown.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={children.has(s.id)} onChange={() => toggle(s.id)} className="rounded border-slate-300" />
                    {label(s)}
                  </label>
                ))}
              </div>
            </div>
          )}
          {role === "school_admin" && <p className="md:col-span-2 text-xs text-amber-700 font-medium">A school admin can do everything you can, including inviting and removing staff.</p>}
          <div className="md:col-span-2 flex items-center gap-3">
            <Button type="submit" disabled={submitting} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Create invite
            </Button>
            <ErrorText>{error}</ErrorText>
          </div>
        </form>
      </CardContent>
    </Panel>
  );
}
