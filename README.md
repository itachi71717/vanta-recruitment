# Vanta Recruitment

> Place South African cold callers & appointment setters into remote roles in the US, UK & Australia at massive scale.

## What It Does

| Feature | Detail |
|---|---|
| **Job Discovery** | Searches Jobicy, Remote OK, Himalayas & Arbeitnow for real, active jobs — appointment setters, cold callers, SDRs, BDRs |
| **Bulk Import** | One click loads 1,000+ actively-hiring companies with job titles, salary ranges & apply URLs |
| **Email Finder** | Hunter.io & Apollo.io integration — finds real, verified hiring manager emails from company domains |
| **Phone / WhatsApp** | Google Maps Places API pulls real business phone numbers |
| **Company Enrichment** | Clearbit & Apollo fill in what every company does, their size & industry |
| **Outreach Engine** | Pre-built email & WhatsApp templates, sends via Resend, tracks follow-ups |
| **Candidate Database** | Store CV links, Loom video links, skills, languages, rating |
| **Pipeline** | Kanban board — Submitted → Screening → Interview → Offer → Placed |
| **Revenue Tracking** | Tracks your placement fee and candidate pay per deal |

---

## Setup (5 minutes)

### 1. Clone & install
```bash
git clone https://github.com/YOUR_USERNAME/vanta-recruitment.git
cd vanta-recruitment
npm install
```

### 2. Set up a free database (Neon)
1. Go to [neon.tech](https://neon.tech) → Sign up free
2. Create a new project → copy the **Connection string**
3. Create `.env.local` from the example:
```bash
cp .env.local.example .env.local
```
4. Paste your Neon connection string as `DATABASE_URL`

### 3. Create the database tables
```bash
npx prisma db push
```

### 4. Run locally
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000)

---

## API Keys (add in Settings page)

| Service | Purpose | Free Tier | Link |
|---|---|---|---|
| **Hunter.io** | Email finder | 25/month | [hunter.io/api-keys](https://hunter.io/api-keys) |
| **Apollo.io** | Contact + company data | 50 credits/month | [apollo.io](https://app.apollo.io/#/settings/integrations/api) |
| **Clearbit** | Company descriptions | 50/month | [clearbit.com/keys](https://clearbit.com/keys) |
| **Google Maps** | Phone numbers | $200 free/month | [console.cloud.google.com](https://console.cloud.google.com/apis/credentials) |
| **Resend** | Send outreach emails | 100/day free | [resend.com](https://resend.com/api-keys) |

---

## Deploy to Vercel

```bash
npm install -g vercel
vercel --prod
```

Set these environment variables in Vercel dashboard:
- `DATABASE_URL` — your Neon PostgreSQL connection string

Then go to **Settings** in the app to add your API keys (stored in the database).

---

## How the Money Works

1. Find a company in the US paying **$4,000/month** for an appointment setter
2. Place a SA candidate you pay **$1,200/month**
3. Charge the company a **placement fee** (1–2 months salary = $4,000–$8,000 one-time)
4. Or charge a **monthly markup** (pocket the $2,800/month difference)
5. Scale to 50 placements = **$140,000/month recurring**

---

Built with Next.js 14, Prisma, PostgreSQL (Neon), Tailwind CSS.
