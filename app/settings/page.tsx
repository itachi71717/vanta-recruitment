"use client";
import { useEffect, useState } from "react";
import { Save, Loader2, Eye, EyeOff, ExternalLink, CheckCircle, AlertCircle } from "lucide-react";

interface SettingsData {
  hunterApiKey?: string;
  clearbitApiKey?: string;
  resendApiKey?: string;
  resendFromEmail?: string;
  googleMapsApiKey?: string;
  apolloApiKey?: string;
  senderName?: string;
  senderEmail?: string;
}

function KeyField({
  label, value, onChange, link, description, free,
}: {
  label: string; value: string; onChange: (v: string) => void;
  link: string; description: string; free: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="border border-slate-200 rounded-lg p-4">
      <div className="flex items-start justify-between mb-2">
        <div>
          <div className="font-medium text-slate-900 text-sm">{label}</div>
          <div className="text-xs text-slate-500 mt-0.5">{description}</div>
          <div className="text-xs text-green-600 mt-0.5">Free tier: {free}</div>
        </div>
        <a href={link} target="_blank" rel="noreferrer" className="text-violet-600 hover:text-violet-800 text-xs flex items-center gap-1 ml-4 flex-shrink-0">
          Get API key <ExternalLink size={11} />
        </a>
      </div>
      <div className="relative mt-2">
        <input
          type={show ? "text" : "password"}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Paste your API key here…"
          className="pr-10"
        />
        <button
          onClick={() => setShow(p => !p)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
        >
          {show ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
      {value && (
        <div className="text-xs text-green-600 flex items-center gap-1 mt-1.5">
          <CheckCircle size={11} /> Key saved
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsData>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/settings").then(r => r.json()).then(d => setSettings(d.data || {})).catch(() => {});
  }, []);

  const save = async () => {
    setSaving(true);
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const set = (k: keyof SettingsData) => (v: string) => setSettings(p => ({ ...p, [k]: v }));

  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Settings & API Keys</h1>
        <p className="text-slate-500 mt-1 text-sm">
          Add your API keys to unlock auto email-finding, company enrichment, mass outreach and phone number lookup.
          All keys are stored securely in your database.
        </p>
      </div>

      <div className="card p-5 mb-5">
        <h2 className="font-semibold text-slate-900 mb-1">Your Identity</h2>
        <p className="text-xs text-slate-500 mb-4">Used in outreach templates and email signatures.</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Your Name / Agency Name</label>
            <input value={settings.senderName || ""} onChange={e => set("senderName")(e.target.value)} placeholder="Vanta Recruitment" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Your Reply-To Email</label>
            <input type="email" value={settings.senderEmail || ""} onChange={e => set("senderEmail")(e.target.value)} placeholder="ian@vantarecruitment.com" />
          </div>
        </div>
      </div>

      <div className="space-y-4 mb-6">
        <h2 className="font-semibold text-slate-900">API Keys</h2>

        <KeyField
          label="Hunter.io — Email Finder"
          description="Finds real email addresses from company domains. Powers the 'Find Email' and mass enrichment features."
          free="25 searches/month free — paid plans from $49/mo for 500"
          link="https://hunter.io/api-keys"
          value={settings.hunterApiKey || ""}
          onChange={set("hunterApiKey")}
        />

        <KeyField
          label="Apollo.io — Contact & Company Data"
          description="Enriches companies with employee contacts, LinkedIn profiles, phone numbers & what they do. Best for scale."
          free="50 email credits/month free — paid from $49/mo"
          link="https://app.apollo.io/#/settings/integrations/api"
          value={settings.apolloApiKey || ""}
          onChange={set("apolloApiKey")}
        />

        <KeyField
          label="Clearbit — Company Enrichment"
          description="Tells you what a company does, their size, industry, and description. Auto-fills company profiles."
          free="50 enrichments/month free"
          link="https://clearbit.com/keys"
          value={settings.clearbitApiKey || ""}
          onChange={set("clearbitApiKey")}
        />

        <KeyField
          label="Google Maps — Phone Number Lookup"
          description="Finds real business phone numbers (WhatsApp-enabled) from Google Maps business listings."
          free="$200 free credits/month (~40,000 lookups)"
          link="https://console.cloud.google.com/apis/credentials"
          value={settings.googleMapsApiKey || ""}
          onChange={set("googleMapsApiKey")}
        />

        <div className="border border-slate-200 rounded-lg p-4">
          <div className="flex items-start justify-between mb-2">
            <div>
              <div className="font-medium text-slate-900 text-sm">Resend — Email Sending</div>
              <div className="text-xs text-slate-500 mt-0.5">Sends your outreach emails. Tracks opens, bounces & replies.</div>
              <div className="text-xs text-green-600 mt-0.5">Free tier: 100 emails/day, 3,000/month</div>
            </div>
            <a href="https://resend.com/api-keys" target="_blank" rel="noreferrer" className="text-violet-600 hover:text-violet-800 text-xs flex items-center gap-1 ml-4 flex-shrink-0">
              Get API key <ExternalLink size={11} />
            </a>
          </div>
          <div className="grid grid-cols-1 gap-2 mt-2">
            <div className="relative">
              <input
                type="password"
                value={settings.resendApiKey || ""}
                onChange={e => set("resendApiKey")(e.target.value)}
                placeholder="re_xxxxxxxxxxxxxxxxxxxx"
              />
            </div>
            <input
              type="email"
              value={settings.resendFromEmail || ""}
              onChange={e => set("resendFromEmail")(e.target.value)}
              placeholder="From email: outreach@yourdomain.com"
            />
          </div>
          <div className="text-xs text-amber-600 mt-2 flex items-center gap-1">
            <AlertCircle size={11} />
            You must verify your sending domain in Resend before emails will deliver.
          </div>
        </div>
      </div>

      <div className="card p-5 mb-6 bg-violet-50 border-violet-200">
        <h3 className="font-semibold text-violet-900 mb-2">Recommended Setup for Thousands of Contacts</h3>
        <ol className="text-sm text-violet-800 space-y-1.5 list-decimal list-inside">
          <li>Sign up for <strong>Apollo.io</strong> (best value — contacts + company data at scale)</li>
          <li>Sign up for <strong>Hunter.io</strong> (backup email finder)</li>
          <li>Sign up for <strong>Resend</strong> + verify your domain (mass email sending)</li>
          <li>Get a <strong>Google Maps API key</strong> (phone/WhatsApp number lookup)</li>
          <li>Go to <strong>Job Discovery → Bulk Import</strong> and import 1,000+ companies at once</li>
          <li>Go to <strong>Companies → Enrich All</strong> to auto-find emails, phones & company descriptions</li>
        </ol>
      </div>

      <button onClick={save} disabled={saving} className="btn btn-primary">
        {saving ? <Loader2 size={15} className="animate-spin" /> : saved ? <CheckCircle size={15} /> : <Save size={15} />}
        {saving ? "Saving…" : saved ? "Saved!" : "Save Settings"}
      </button>
    </div>
  );
}
