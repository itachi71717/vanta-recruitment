const STATUS_STYLES: Record<string, string> = {
  // Company statuses
  new: "bg-slate-100 text-slate-700",
  contacted: "bg-blue-100 text-blue-700",
  replied: "bg-yellow-100 text-yellow-700",
  meeting: "bg-purple-100 text-purple-700",
  deal: "bg-green-100 text-green-700",
  no_response: "bg-red-100 text-red-600",
  // Candidate
  available: "bg-green-100 text-green-700",
  in_process: "bg-blue-100 text-blue-700",
  placed: "bg-violet-100 text-violet-700",
  unavailable: "bg-slate-100 text-slate-500",
  // Pipeline
  submitted: "bg-blue-100 text-blue-700",
  screening: "bg-yellow-100 text-yellow-700",
  interview: "bg-orange-100 text-orange-700",
  offer: "bg-purple-100 text-purple-700",
  rejected: "bg-red-100 text-red-600",
  // Outreach
  draft: "bg-slate-100 text-slate-500",
  sent: "bg-blue-100 text-blue-700",
  bounced: "bg-red-100 text-red-600",
  // Job
  active: "bg-green-100 text-green-700",
  filled: "bg-slate-100 text-slate-500",
  expired: "bg-red-100 text-red-600",
};

export default function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_STYLES[status] || "bg-slate-100 text-slate-600";
  return (
    <span className={`badge ${cls}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}
