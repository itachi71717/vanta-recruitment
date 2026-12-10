"use client";
import { useEffect, useState } from "react";
import { Building2, Users, Send, TrendingUp, DollarSign, CheckCircle, Clock, ArrowRight } from "lucide-react";
import Link from "next/link";

interface Stats {
  companies: { total: number; contacted: number; replied: number; deal: number };
  candidates: { total: number; available: number; placed: number };
  applications: { total: number; placed: number };
  outreaches: number;
  revenue: number;
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color,
}: {
  icon: React.ElementType;
  label: string;
  value: number | string;
  sub?: string;
  color: string;
}) {
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-slate-500 text-sm mb-1">{label}</div>
          <div className="text-3xl font-bold text-slate-900">{value}</div>
          {sub && <div className="text-xs text-slate-400 mt-1">{sub}</div>}
        </div>
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${color}`}>
          <Icon size={20} className="text-white" />
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    fetch("/api/stats").then((r) => r.json()).then(setStats).catch(() => {});
  }, []);

  const s = stats;

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <p className="text-slate-500 mt-1">
          Welcome to Vanta Recruitment — your global placement command centre.
        </p>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={Building2}
          label="Companies Found"
          value={s?.companies.total ?? "—"}
          sub={`${s?.companies.contacted ?? 0} contacted`}
          color="bg-blue-500"
        />
        <StatCard
          icon={Send}
          label="Outreach Sent"
          value={s?.outreaches ?? "—"}
          sub={`${s?.companies.replied ?? 0} replied`}
          color="bg-violet-500"
        />
        <StatCard
          icon={Users}
          label="Candidates"
          value={s?.candidates.total ?? "—"}
          sub={`${s?.candidates.available ?? 0} available now`}
          color="bg-emerald-500"
        />
        <StatCard
          icon={DollarSign}
          label="Revenue Earned"
          value={s ? `$${(s.revenue).toLocaleString()}` : "—"}
          sub={`${s?.applications.placed ?? 0} placements`}
          color="bg-amber-500"
        />
      </div>

      {/* Pipeline summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <div className="card p-5">
          <h2 className="font-semibold text-slate-900 mb-4">Company Pipeline</h2>
          <div className="space-y-3">
            {[
              { label: "New / Not contacted", value: (s?.companies.total ?? 0) - (s?.companies.contacted ?? 0) - (s?.companies.replied ?? 0) - (s?.companies.deal ?? 0), color: "bg-slate-200" },
              { label: "Contacted", value: s?.companies.contacted ?? 0, color: "bg-blue-400" },
              { label: "Replied", value: s?.companies.replied ?? 0, color: "bg-yellow-400" },
              { label: "Deal Signed", value: s?.companies.deal ?? 0, color: "bg-green-400" },
            ].map((row) => (
              <div key={row.label} className="flex items-center gap-3">
                <div className={`w-2.5 h-2.5 rounded-full ${row.color}`} />
                <span className="text-sm text-slate-600 flex-1">{row.label}</span>
                <span className="text-sm font-semibold text-slate-900">{row.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <h2 className="font-semibold text-slate-900 mb-4">Quick Actions</h2>
          <div className="space-y-2">
            {[
              { href: "/discovery", label: "Find new jobs & companies", icon: TrendingUp, color: "text-violet-600" },
              { href: "/outreach", label: "Send outreach to companies", icon: Send, color: "text-blue-600" },
              { href: "/candidates", label: "Add new candidates", icon: Users, color: "text-emerald-600" },
              { href: "/pipeline", label: "Update pipeline statuses", icon: CheckCircle, color: "text-amber-600" },
            ].map(({ href, label, icon: Icon, color }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-3 p-3 rounded-lg hover:bg-slate-50 transition-colors group"
              >
                <Icon size={16} className={color} />
                <span className="text-sm text-slate-700 flex-1">{label}</span>
                <ArrowRight size={14} className="text-slate-300 group-hover:text-slate-500 transition-colors" />
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* How it works */}
      <div className="card p-6">
        <h2 className="font-semibold text-slate-900 mb-4">How Vanta Works</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[
            { step: "1", title: "Discover Jobs", desc: "Search live job boards for appointment setter & cold caller roles in US, UK, AU." },
            { step: "2", title: "Find Contact", desc: "Auto-find the hiring manager's email via Hunter.io — real people, real inboxes." },
            { step: "3", title: "Send Outreach", desc: "Send a personalised pitch offering your SA candidates. Track replies automatically." },
            { step: "4", title: "Place & Earn", desc: "Submit candidate CVs + videos. Close the deal. Collect your placement fee." },
          ].map((s) => (
            <div key={s.step} className="text-center">
              <div className="w-9 h-9 rounded-full bg-violet-100 text-violet-700 font-bold text-sm flex items-center justify-center mx-auto mb-2">
                {s.step}
              </div>
              <div className="font-medium text-slate-900 text-sm mb-1">{s.title}</div>
              <div className="text-xs text-slate-500">{s.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
