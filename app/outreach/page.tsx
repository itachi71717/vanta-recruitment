"use client";
import { useEffect, useState, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Send, Loader2, Mail, MessageSquare, Copy, Check, Clock } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { EMAIL_TEMPLATES, WHATSAPP_TEMPLATES, fillTemplate } from "@/lib/outreachTemplates";

interface Outreach {
  id: string;
  type: string;
  subject?: string;
  message: string;
  status: string;
  sentAt?: string;
  followUpAt?: string;
  company: { name: string; country: string; email?: string };
  createdAt: string;
}

function OutreachContent() {
  const params = useSearchParams();
  const preCompanyId = params.get("companyId") || "";
  const preCompanyName = params.get("company") || "";
  const preEmail = params.get("email") || "";

  const [tab, setTab] = useState<"compose" | "history">("compose");
  const [companyId, setCompanyId] = useState(preCompanyId);
  const [companies, setCompanies] = useState<{ id: string; name: string; email?: string; status: string }[]>([]);
  const [templateId, setTemplateId] = useState("intro-cold-call");
  const [type, setType] = useState<"email" | "whatsapp">("email");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outreaches, setOutreaches] = useState<Outreach[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    fetch("/api/companies").then(r => r.json()).then(setCompanies);
    loadHistory();
  }, []);

  const loadHistory = async () => {
    setLoadingHistory(true);
    const r = await fetch("/api/outreach");
    setOutreaches(await r.json());
    setLoadingHistory(false);
  };

  const selectedCompany = companies.find(c => c.id === companyId);
  const allTemplates = type === "email" ? EMAIL_TEMPLATES : WHATSAPP_TEMPLATES;
  const selectedTemplate = allTemplates.find(t => t.id === templateId) || allTemplates[0];

  const applyTemplate = useCallback((tmpl: typeof selectedTemplate) => {
    const vars = {
      firstName: "there",
      companyName: selectedCompany?.name || preCompanyName || "your company",
      senderName: "Vanta Recruitment Team",
      senderEmail: "outreach@vantarecruitment.com",
    };
    if (tmpl) {
      setSubject(fillTemplate(tmpl.subject || "", vars));
      setMessage(fillTemplate(tmpl.body, vars));
    }
  }, [selectedCompany, preCompanyName]);

  useEffect(() => {
    applyTemplate(selectedTemplate);
  }, [templateId, type, companyId]);

  const sendEmail = async () => {
    if (!companyId || !message) return;
    const toEmail = selectedCompany?.email || preEmail;
    if (!toEmail) return alert("No email address for this company. Use 'Find email' on the Companies page first.");
    setSending(true);
    const r = await fetch("/api/send-outreach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, subject, message, toEmail }),
    });
    const data = await r.json();
    setSending(false);
    if (data.ok) { setSent(true); loadHistory(); setTimeout(() => setSent(false), 3000); }
    else alert(data.error || "Failed to send");
  };

  const saveWhatsApp = async () => {
    if (!companyId || !message) return;
    await fetch("/api/outreach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, type: "whatsapp", message, status: "sent", sentAt: new Date() }),
    });
    loadHistory();
  };

  const copyMessage = () => {
    navigator.clipboard.writeText(message);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Outreach</h1>
        <p className="text-slate-500 mt-0.5 text-sm">Send personalised emails and WhatsApp messages to companies at scale.</p>
      </div>

      <div className="flex gap-2 mb-6">
        {(["compose", "history"] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`btn ${tab === t ? "btn-primary" : "btn-secondary"}`}
          >
            {t === "compose" ? <><Mail size={15}/> Compose</> : <><Clock size={15}/> History ({outreaches.length})</>}
          </button>
        ))}
      </div>

      {tab === "compose" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: settings */}
          <div className="space-y-4">
            <div className="card p-4">
              <label className="text-xs font-medium text-slate-600 mb-2 block">Company</label>
              <select
                value={companyId}
                onChange={e => setCompanyId(e.target.value)}
              >
                <option value="">Select company…</option>
                {companies.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {selectedCompany?.email && (
                <div className="text-xs text-green-600 mt-1.5 flex items-center gap-1">
                  <Mail size={11} /> {selectedCompany.email}
                </div>
              )}
              {selectedCompany && !selectedCompany.email && (
                <div className="text-xs text-amber-600 mt-1.5">⚠ No email — find it on the Companies page</div>
              )}
            </div>

            <div className="card p-4">
              <label className="text-xs font-medium text-slate-600 mb-2 block">Channel</label>
              <div className="flex gap-2">
                <button
                  onClick={() => { setType("email"); setTemplateId("intro-cold-call"); }}
                  className={`btn flex-1 ${type === "email" ? "btn-primary" : "btn-secondary"}`}
                >
                  <Mail size={14} /> Email
                </button>
                <button
                  onClick={() => { setType("whatsapp"); setTemplateId("wa-intro"); }}
                  className={`btn flex-1 ${type === "whatsapp" ? "btn-primary" : "btn-secondary"}`}
                >
                  <MessageSquare size={14} /> WhatsApp
                </button>
              </div>
            </div>

            <div className="card p-4">
              <label className="text-xs font-medium text-slate-600 mb-2 block">Template</label>
              <div className="space-y-1.5">
                {allTemplates.map(t => (
                  <button
                    key={t.id}
                    onClick={() => setTemplateId(t.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                      templateId === t.id ? "bg-violet-50 text-violet-700 font-medium" : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right: composer */}
          <div className="lg:col-span-2 card p-5">
            {type === "email" && (
              <div className="mb-3">
                <label className="text-xs font-medium text-slate-600 mb-1 block">Subject</label>
                <input value={subject} onChange={e => setSubject(e.target.value)} className="font-medium" />
              </div>
            )}
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Message</label>
              <textarea
                value={message}
                onChange={e => setMessage(e.target.value)}
                rows={16}
                className="font-mono text-sm"
              />
            </div>
            <div className="flex items-center gap-2 mt-4">
              {type === "email" ? (
                <button
                  onClick={sendEmail}
                  disabled={sending || !companyId || !message}
                  className="btn btn-primary"
                >
                  {sending ? <Loader2 size={15} className="animate-spin" /> : sent ? <Check size={15} /> : <Send size={15} />}
                  {sending ? "Sending…" : sent ? "Sent!" : "Send Email"}
                </button>
              ) : (
                <>
                  <button onClick={copyMessage} className="btn btn-secondary">
                    {copied ? <><Check size={14} /> Copied!</> : <><Copy size={14} /> Copy Message</>}
                  </button>
                  <button onClick={saveWhatsApp} disabled={!companyId} className="btn btn-primary">
                    <Check size={14} /> Mark as Sent
                  </button>
                </>
              )}
              <span className="text-xs text-slate-400 ml-2">
                {type === "email" ? "Sent via Resend (requires RESEND_API_KEY)" : "Copy and paste into WhatsApp Business"}
              </span>
            </div>
          </div>
        </div>
      )}

      {tab === "history" && (
        loadingHistory ? (
          <div className="text-center py-16"><Loader2 size={28} className="animate-spin mx-auto text-slate-300" /></div>
        ) : outreaches.length === 0 ? (
          <div className="text-center py-16 text-slate-400">No outreach sent yet.</div>
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Company</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Type</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Subject / Preview</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Status</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Sent</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">Follow Up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outreaches.map((o) => (
                  <tr key={o.id} className="table-row-hover">
                    <td className="px-4 py-3 font-medium text-slate-900">{o.company.name}</td>
                    <td className="px-4 py-3">
                      <span className="badge bg-slate-100 text-slate-600">{o.type}</span>
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      <div className="text-slate-700 font-medium text-xs truncate">{o.subject}</div>
                      <div className="text-slate-400 text-xs truncate">{o.message.slice(0, 60)}…</div>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
                    <td className="px-4 py-3 text-slate-400 text-xs">
                      {o.sentAt ? new Date(o.sentAt).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-400 text-xs">
                      {o.followUpAt ? (
                        <span className={new Date(o.followUpAt) <= new Date() ? "text-red-500 font-medium" : ""}>
                          {new Date(o.followUpAt).toLocaleDateString()}
                        </span>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

export default function OutreachPage() {
  return (
    <Suspense fallback={<div className="text-center py-20 text-slate-400"><Loader2 className="animate-spin mx-auto" size={28} /></div>}>
      <OutreachContent />
    </Suspense>
  );
}
