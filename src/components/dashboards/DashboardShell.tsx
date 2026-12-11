"use client";

/**
 * The frame every school dashboard shares: sidebar with sections, the
 * signed-in person and sign-out, and a header naming the open section.
 */
import type { ComponentType, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, LogOut } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/BrandLogo";

export type ShellSection = { id: string; label: string; icon: ComponentType<{ className?: string }> };

export default function DashboardShell({
  sections,
  active,
  onSelect,
  roleLabel,
  children,
}: {
  sections: readonly ShellSection[];
  active: string;
  onSelect: (id: string) => void;
  roleLabel: string;
  children: ReactNode;
}) {
  const { user, signOut } = useAuth();
  const router = useRouter();
  const school = user?.schoolName ?? null;
  const initials = user?.name ? user.name.split(" ").map((n) => n[0]).join("").slice(0, 2) : "?";

  const handleSignOut = async () => {
    await signOut();
    router.push(user?.schoolSlug ? `/s/${user.schoolSlug}` : "/");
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
              <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-widest truncate max-w-[10rem]">{school ?? roleLabel}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {sections.map((item) => (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              aria-current={active === item.id ? "page" : undefined}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                active === item.id ? "bg-slate-900 text-white shadow-md" : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
              }`}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-100/50">
          <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50/80 border border-slate-100">
            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-sm font-bold text-slate-600 border border-slate-200">{initials}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-slate-800 truncate">{user?.name || user?.email}</p>
              <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                <BadgeCheck className="w-3 h-3 text-blue-600" /> {roleLabel}
              </p>
            </div>
            <Button variant="ghost" size="icon" aria-label="Sign out" className="text-slate-500 hover:text-slate-900 hover:bg-slate-200/80 rounded-full" onClick={handleSignOut}>
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </aside>

      <main className="ml-64">
        <header className="bg-white/80 backdrop-blur-md border-b border-slate-100/50 px-8 py-4 sticky top-0 z-40">
          <h2 className="text-lg font-bold tracking-tight">{sections.find((s) => s.id === active)?.label}</h2>
          <p className="text-xs text-slate-500 font-medium">{school ?? "Your school"}</p>
        </header>
        <div className="p-8 max-w-[1400px]">{children}</div>
      </main>
    </div>
  );
}
