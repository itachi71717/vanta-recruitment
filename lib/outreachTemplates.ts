export interface Template {
  id: string;
  name: string;
  type: "email" | "whatsapp";
  subject?: string;
  body: string;
}

export const EMAIL_TEMPLATES: Template[] = [
  {
    id: "intro-cold-call",
    name: "Intro – Cold Caller / Appointment Setter",
    type: "email",
    subject: "Pre-vetted Cold Callers & Appointment Setters – No Risk, Pay on Results",
    body: `Hi {{firstName}},

I hope this finds you well.

I run Vanta Recruitment, a specialist agency placing high-performance cold callers and appointment setters for companies like yours.

We have a pool of 500+ pre-screened, English-speaking candidates based in South Africa — trained, motivated, and ready to start immediately at a fraction of the cost of a US-based hire.

**What we offer:**
- Dedicated appointment setters / cold callers (remote, full-time or part-time)
- Pre-recorded video interviews so you can see them before you decide
- 30-day replacement guarantee if they're not the right fit
- Simple, transparent fee structure — you only pay when you hire

I'd love to send you 3–5 candidate profiles and videos with zero commitment. Would that be useful?

Best regards,
{{senderName}}
Vanta Recruitment
{{senderEmail}}
`,
  },
  {
    id: "follow-up-1",
    name: "Follow-Up #1 (3 days after intro)",
    type: "email",
    subject: "Re: Pre-vetted Cold Callers – Quick Follow-Up",
    body: `Hi {{firstName}},

Just following up on my email from a few days ago.

I noticed {{companyName}} is actively hiring for sales/outreach roles and I believe we can get you a great candidate faster and cheaper than a job board.

Would you be open to a quick 10-minute call this week?

{{senderName}}
Vanta Recruitment
`,
  },
  {
    id: "follow-up-2",
    name: "Follow-Up #2 (7 days – last attempt)",
    type: "email",
    subject: "Last email – Appointment Setters for {{companyName}}",
    body: `Hi {{firstName}},

I'll keep this short — I won't reach out again after this.

We placed 12 appointment setters last month for companies running outbound sales campaigns. All remote, English-speaking, available immediately.

If you're open to it, I'll send you 3 video profiles today, no commitment.

If the timing isn't right, no worries at all.

{{senderName}}
Vanta Recruitment
`,
  },
];

export const WHATSAPP_TEMPLATES: Template[] = [
  {
    id: "wa-intro",
    name: "WhatsApp Intro",
    type: "whatsapp",
    body: `Hi {{firstName}} 👋

I'm {{senderName}} from Vanta Recruitment. We place remote appointment setters and cold callers for companies in the US, UK and Australia.

I see {{companyName}} is hiring for sales roles. We have pre-screened, English-speaking candidates ready to start immediately — available for a fraction of US rates.

Can I send you 2-3 candidate video profiles? Zero commitment.`,
  },
  {
    id: "wa-followup",
    name: "WhatsApp Follow-Up",
    type: "whatsapp",
    body: `Hey {{firstName}}, just checking if you had a moment to look at the candidate profiles I sent?

We've had a few companies snap up these candidates this week so I wanted to follow up before they're taken. Happy to jump on a quick call if easier!`,
  },
];

export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] || `{{${key}}}`);
}
