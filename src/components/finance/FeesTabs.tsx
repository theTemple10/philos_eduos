"use client";

/** The school admin's single "Fees" section: the bursar's three screens as tabs. */
import { useState } from "react";
import FeeSchedulesSection from "./FeeSchedulesSection";
import InvoicesSection from "./InvoicesSection";
import PaymentsSection from "./PaymentsSection";

const TABS = [
  { id: "schedules", label: "Fee schedules" },
  { id: "invoices", label: "Invoices" },
  { id: "payments", label: "Payments" },
] as const;

export default function FeesTabs() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("invoices");
  return (
    <div>
      <div role="tablist" className="inline-flex gap-1 p-1 mb-8 rounded-xl bg-slate-100">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${tab === t.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "schedules" && <FeeSchedulesSection />}
      {tab === "invoices" && <InvoicesSection />}
      {tab === "payments" && <PaymentsSection />}
    </div>
  );
}
