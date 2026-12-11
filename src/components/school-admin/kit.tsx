"use client";

/**
 * Small shared pieces for the school admin's setup screens (M2 step 4),
 * in the dashboard's existing look.
 */
import type { ReactNode, SelectHTMLAttributes } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";

export function SectionHeader({ title, intro, action }: { title: string; intro: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 mb-8">
      <div>
        <h1 className="text-3xl font-extrabold text-slate-900 mb-2 tracking-tight">{title}</h1>
        <p className="text-slate-500 font-medium max-w-3xl">{intro}</p>
      </div>
      {action}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-bold text-slate-700 block mb-2">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500 mt-1 block">{hint}</span>}
    </label>
  );
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50/50 text-sm font-medium text-slate-700 focus:ring-blue-500 focus:border-blue-500 disabled:opacity-60 ${props.className ?? ""}`}
    />
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <Card className={`border-0 shadow-sm bg-white/60 backdrop-blur-sm border-slate-100 ${className}`}>{children}</Card>;
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-slate-100 bg-slate-50/50">
            {head.map((h, i) => (
              <th key={i} className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 first:pl-6 last:pr-6">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {children}
          {empty && (
            <tr>
              <td colSpan={head.length} className="p-6 text-center text-sm text-slate-500 font-medium">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Badge({ tone = "slate", children }: { tone?: "slate" | "green" | "amber" | "red" | "blue"; children: ReactNode }) {
  const tones = {
    slate: "bg-slate-50 text-slate-600 border-slate-200",
    green: "bg-green-50 text-green-700 border-green-100",
    amber: "bg-amber-50 text-amber-700 border-amber-100",
    red: "bg-red-50 text-red-700 border-red-100",
    blue: "bg-blue-50 text-blue-700 border-blue-100",
  };
  return <span className={`text-[11px] font-bold px-2 py-1 rounded-full uppercase tracking-wider border ${tones[tone]}`}>{children}</span>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="text-sm text-red-600 font-medium">{children}</p> : null;
}

export function Loading({ what }: { what: string }) {
  return <div className="animate-pulse text-slate-500 font-medium mb-4">Loading {what}…</div>;
}

/** Run an API change: toast the outcome, refresh on success. Returns whether it worked. */
export async function attempt(action: () => Promise<unknown>, success: string, after?: () => unknown): Promise<boolean> {
  try {
    await action();
    toast.success(success);
    await after?.();
    return true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "That didn't work. Please try again.");
    return false;
  }
}

export const ROLE_LABELS: Record<string, string> = {
  school_admin: "School admin",
  registrar: "Registrar",
  bursar: "Bursar",
  teacher: "Teacher",
  staff: "Staff",
  parent: "Parent",
  student: "Student",
};

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

/** One row of GET /api/classes. */
export type ClassRow = {
  id: string;
  level: string;
  arm: string;
  name: string;
  capacity: number | null;
  formTeacherId: string | null;
  formTeacherName: string | null;
  studentCount: number;
};

/** "JSS 1 Gold (12/40)": the class with this session's head count. */
export const classWithCount = (c: ClassRow) => `${c.name} (${c.studentCount}${c.capacity ? `/${c.capacity}` : ""})`;

/** One row of GET /api/students. */
export type StudentRow = {
  id: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  otherNames: string | null;
  dateOfBirth: string | null;
  status: "active" | "graduated" | "withdrawn";
  classId: string | null;
  className: string | null;
};

export const studentName = (s: Pick<StudentRow, "firstName" | "lastName" | "otherNames">) =>
  [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(" ");
