"use client";

/**
 * The platform console, /admin (M2 step 3): for the super-admin only.
 * Create schools, suspend or reactivate them, and invite each school's
 * admins. The server decides who may do this (requirePlatformAdmin); this
 * page only reflects it.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, LogOut, Plus, School, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { InviteCodePanel, type NewInvite } from "@/components/auth/InviteCodePanel";
import { useAuth } from "@/hooks/use-auth";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api/client";
import { BrandMark } from "@/components/BrandLogo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type SchoolSummary = {
  id: string;
  name: string;
  slug: string;
  curriculum: string;
  status: "active" | "suspended";
  createdAt: string;
  members: number;
  students: number;
  admins: number;
};

type Invite = {
  id: string;
  email: string;
  role: string;
  status: "pending" | "used" | "expired";
  expiresAt: string;
  createdAt: string;
};

const CURRICULA = [
  { value: "waec_neco", label: "WAEC / NECO" },
  { value: "cambridge", label: "Cambridge" },
  { value: "ib", label: "IB" },
  { value: "american", label: "American" },
];

const curriculumLabel = (value: string) => CURRICULA.find((c) => c.value === value)?.label ?? value;

/** "Prudence High School" → "prudence-high-school" (the server checks the final form). */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function PlatformConsole() {
  const { user, isLoading, signOut } = useAuth();
  const router = useRouter();
  const [schools, setSchools] = useState<SchoolSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [inviteFor, setInviteFor] = useState<SchoolSummary | null>(null);
  const isPlatformAdmin = user?.platformRole === "super_admin";

  const load = useCallback(async () => {
    try {
      setSchools(await apiGet<SchoolSummary[]>("/api/platform/schools"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn't load schools.");
    }
  }, []);

  useEffect(() => {
    if (isPlatformAdmin) load();
  }, [isPlatformAdmin, load]);

  const handleSignOut = async () => {
    await signOut();
    router.push("/auth");
  };

  const toggleStatus = async (school: SchoolSummary) => {
    const suspending = school.status === "active";
    if (
      suspending &&
      !window.confirm(`Suspend ${school.name}? Its members won't be able to sign in until you reactivate it. Nothing is deleted.`)
    ) {
      return;
    }
    try {
      await apiPatch("/api/platform/schools", { id: school.id, status: suspending ? "suspended" : "active" });
      toast.success(suspending ? `${school.name} suspended` : `${school.name} reactivated`);
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change that school.");
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50/80">
        <div className="animate-pulse text-slate-500 font-medium">Loading console…</div>
      </div>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50/80 px-4">
        <div role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-bold text-slate-900">Platform administrators only</h1>
          <p className="mt-2 text-sm text-slate-500">This console is for running Philos EduOS itself.</p>
          <div className="mt-6 flex justify-center">
            <Button onClick={() => router.push("/dashboard")}>Go to your dashboard</Button>
          </div>
        </div>
      </div>
    );
  }

  const active = (schools ?? []).filter((s) => s.status === "active").length;
  const needAdmin = (schools ?? []).filter((s) => s.status === "active" && s.admins === 0).length;

  return (
    <div className="min-h-screen bg-slate-50/80 text-slate-900">
      <header className="bg-white/80 backdrop-blur-md border-b border-slate-100/50 px-8 py-4 sticky top-0 z-40">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9" />
            <div>
              <h1 className="font-extrabold text-lg tracking-[-0.02em]">
                Philos <span className="text-yellow-500">EduOS</span>
              </h1>
              <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-widest flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-blue-600" /> Platform console
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-500 font-medium hidden sm:inline">{user?.email}</span>
            <Button variant="ghost" size="sm" onClick={handleSignOut} className="gap-2 text-slate-600">
              <LogOut className="w-4 h-4" /> Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-8 space-y-8">
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Schools" value={schools?.length ?? "—"} />
          <Stat label="Active" value={schools ? active : "—"} />
          <Stat label="Waiting for an admin" value={schools ? needAdmin : "—"} highlight={needAdmin > 0} />
        </div>

        <NewSchoolForm onCreated={(school) => { load(); setInviteFor(school); }} />

        <section>
          <h2 className="text-xl font-extrabold tracking-tight mb-4">Schools</h2>
          {loadError && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{loadError}</p>}
          <Card className="border-0 shadow-sm bg-white/60 border-slate-100">
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/50">
                    {["School", "Curriculum", "Status", "Members", "Students", "Admins", ""].map((h) => (
                      <th key={h} className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 first:pl-6 last:pr-6">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(schools ?? []).map((school) => (
                    <tr key={school.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                      <td className="p-4 pl-6">
                        <p className="text-sm font-semibold text-slate-800">{school.name}</p>
                        <a href={`/s/${school.slug}`} className="text-xs text-blue-600 font-medium hover:underline">
                          /s/{school.slug}
                        </a>
                      </td>
                      <td className="p-4 text-sm text-slate-600 font-medium">{curriculumLabel(school.curriculum)}</td>
                      <td className="p-4">
                        <span
                          className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider border ${
                            school.status === "active"
                              ? "bg-green-50 text-green-700 border-green-100"
                              : "bg-red-50 text-red-700 border-red-100"
                          }`}
                        >
                          {school.status}
                        </span>
                      </td>
                      <td className="p-4 text-sm font-medium text-slate-700">{school.members}</td>
                      <td className="p-4 text-sm font-medium text-slate-700">{school.students}</td>
                      <td className="p-4 text-sm font-medium">
                        {school.admins > 0 ? (
                          <span className="text-slate-700">{school.admins}</span>
                        ) : (
                          <span className="text-amber-700">None yet</span>
                        )}
                      </td>
                      <td className="p-4 pr-6">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1.5 rounded-xl font-semibold"
                            disabled={school.status !== "active"}
                            onClick={() => setInviteFor(school)}
                          >
                            <UserPlus className="w-3.5 h-3.5" /> Admins
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className={`rounded-xl font-semibold ${
                              school.status === "active" ? "text-red-600 hover:bg-red-50" : "text-green-700 hover:bg-green-50"
                            }`}
                            onClick={() => toggleStatus(school)}
                          >
                            {school.status === "active" ? "Suspend" : "Reactivate"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {schools && schools.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-sm text-slate-500 font-medium">
                        No schools yet. Create the first one above.
                      </td>
                    </tr>
                  )}
                  {!schools && !loadError && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-sm text-slate-500 font-medium animate-pulse">
                        Loading schools…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </section>
      </main>

      <AdminInvites school={inviteFor} onClose={() => { setInviteFor(null); load(); }} />
    </div>
  );
}

function Stat({ label, value, highlight = false }: { label: string; value: number | string; highlight?: boolean }) {
  return (
    <Card className="border-0 shadow-sm bg-white/60 border-slate-100">
      <CardContent className="p-5">
        <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{label}</p>
        <p className={`mt-1 text-3xl font-extrabold tracking-tight ${highlight ? "text-amber-600" : "text-slate-900"}`}>{value}</p>
      </CardContent>
    </Card>
  );
}

function NewSchoolForm({ onCreated }: { onCreated: (school: SchoolSummary) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [curriculum, setCurriculum] = useState("waec_neco");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const school = await apiPost<SchoolSummary>("/api/platform/schools", { name, slug, curriculum });
      toast.success(`${school.name} created`);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setOpen(false);
      onCreated(school);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the school.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
        <Plus className="w-4 h-4" /> New school
      </Button>
    );
  }

  return (
    <Card className="border-0 shadow-sm bg-white/60 border-slate-100">
      <CardContent className="p-6">
        <h2 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
          <School className="w-4 h-4" /> New school
        </h2>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <label className="block">
            <span className="text-sm font-bold text-slate-700 block mb-2">Name</span>
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slugEdited) setSlug(slugify(e.target.value));
              }}
              placeholder="e.g. Prudence High School"
              required
              className="border-slate-200/60 bg-slate-50/50"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-slate-700 block mb-2">Address</span>
            <div className="flex items-center rounded-md border border-slate-200/60 bg-slate-50/50 pl-3 focus-within:ring-2 focus-within:ring-blue-500">
              <span className="text-sm text-slate-400 font-medium">/s/</span>
              <Input
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value.toLowerCase());
                  setSlugEdited(true);
                }}
                placeholder="prudence-high"
                required
                className="border-0 bg-transparent pl-0.5 focus-visible:ring-0 shadow-none"
              />
            </div>
            <span className="text-xs text-slate-500 mt-1 block">Lowercase letters, digits and hyphens. Can&apos;t be changed later.</span>
          </label>
          <label className="block">
            <span className="text-sm font-bold text-slate-700 block mb-2">Curriculum</span>
            <select
              value={curriculum}
              onChange={(e) => setCurriculum(e.target.value)}
              className="w-full h-9 px-3 border border-slate-200 rounded-md bg-slate-50/50 text-sm font-medium text-slate-700"
            >
              {CURRICULA.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <div className="md:col-span-3 flex items-center gap-3">
            <Button type="submit" disabled={submitting} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create school
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {error && <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** A school's admin invites: invite (code shown once), see status, revoke. */
function AdminInvites({ school, onClose }: { school: SchoolSummary | null; onClose: () => void }) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState("");
  const [created, setCreated] = useState<NewInvite | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schoolId = school?.id;

  const load = useCallback(async () => {
    if (!schoolId) return;
    try {
      setInvites(await apiGet<Invite[]>("/api/platform/invites", { schoolId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load invites.");
    }
  }, [schoolId]);

  useEffect(() => {
    setCreated(null);
    setEmail("");
    setError(null);
    setInvites([]);
    load();
  }, [load]);

  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!schoolId) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await apiPost<NewInvite>("/api/platform/invites", { schoolId, email });
      setCreated(result);
      setEmail("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the invite.");
    } finally {
      setSubmitting(false);
    }
  };

  const revoke = async (id: string) => {
    if (!schoolId) return;
    try {
      await apiDelete("/api/platform/invites", { id, schoolId });
      toast.success("Invite withdrawn");
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't withdraw that invite.");
    }
  };

  return (
    <Dialog open={Boolean(school)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{school?.name}: school admins</DialogTitle>
          <DialogDescription>
            Invite the person who will run this school. They join with the code below, then appoint their own staff.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <InviteCodePanel invite={created} onDone={() => setCreated(null)} />
        ) : (
          <form onSubmit={invite} className="flex gap-2">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="principal@school.edu"
              aria-label="Admin's email"
              required
            />
            <Button type="submit" disabled={submitting} className="gap-2 shrink-0">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Invite
            </Button>
          </form>
        )}
        {error && <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>}

        <div className="space-y-2">
          {invites.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/50 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">{i.email}</p>
                <p className="text-xs text-slate-500">
                  {i.status === "used" ? "Joined" : i.status === "expired" ? "Expired" : `Pending, expires ${formatDate(i.expiresAt)}`}
                </p>
              </div>
              {i.status !== "used" && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Withdraw invite for ${i.email}`}
                  className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                  onClick={() => revoke(i.id)}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
