# Vanta Recruitment — Resume Notes
Last updated: 2026-12-11

## Current DB State
- Companies: ~13,000+ (Adzuna Round 3 was inserting ~5,900 more when paused)
- Verified hiring emails: 214
- Sources used: LinkedIn (3 rounds), Adzuna (3 rounds), Reed UK, Indeed RSS, Himalayas (50 pages)

## What to run next (in order):
1. `npx tsx scripts/scrape-job-contacts.ts` — scrapes real job page URLs for hiring emails
2. `npx tsx scripts/scrape-himalayas-emails.ts` — increase MAX_PAGES to 200 for more companies
3. `npx tsx scripts/clean-bad-emails.ts` — remove any generic emails after each harvest
4. More Adzuna batches with fresh keywords (import-adzuna4.ts etc.)

## Key rules (user requirement):
- NEVER guess emails or domains
- ONLY save emails with hiring-specific keywords: recruit, talent, hr@, hiring, people@, careers@, jobs@
- ONLY show companies on the platform that have a verified email or phone
- Companies API default filter: `withContact != "false"` only returns companies with email/phone

## Scripts available:
- `scripts/import-indeed.ts` — Adzuna API (28 keywords) + Indeed RSS
- `scripts/import-adzuna2.ts` — Adzuna round 2 (30 keywords)
- `scripts/import-adzuna3.ts` — Adzuna round 3 (42 keywords) ← was running when paused
- `scripts/import-reed-full.ts` — Reed UK (30 keywords)
- `scripts/scrape-job-contacts.ts` — visits real ATS job URLs for hiring emails
- `scripts/scrape-himalayas-emails.ts` — Himalayas cursor-paginated API (120K jobs total)
- `scripts/clean-bad-emails.ts` — removes generic emails from DB

## Deployed
- Live: https://vanta-recruitment.vercel.app
- GitHub: https://github.com/itachi71717/vanta-recruitment
- DB: Neon PostgreSQL (see .env)
