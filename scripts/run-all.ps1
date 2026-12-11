Write-Host "=== Vanta Recruitment - Full Pipeline ===" -ForegroundColor Cyan

function Run-WithRetry {
    param([string]$Script, [string]$Label)
    Write-Host "`n$Label..." -ForegroundColor Yellow
    for ($i = 1; $i -le 3; $i++) {
        npx tsx $Script
        if ($LASTEXITCODE -eq 0) { return }
        Write-Host "  DB error, waiting 45s for Neon to wake (attempt $i/3)..." -ForegroundColor DarkYellow
        Start-Sleep -Seconds 45
    }
    Write-Host "  Skipping $Script after 3 failures" -ForegroundColor Red
}

Run-WithRetry "scripts/import-adzuna3.ts" "[1/8] Adzuna Round 3"
Run-WithRetry "scripts/import-adzuna4.ts" "[2/8] Adzuna Round 4"
Run-WithRetry "scripts/import-adzuna5.ts" "[3/8] Adzuna Round 5"
Run-WithRetry "scripts/import-adzuna6.ts" "[4/8] Adzuna Round 6"
Run-WithRetry "scripts/import-adzuna7.ts" "[5/8] Adzuna Round 7"
Run-WithRetry "scripts/scrape-ats-emails.ts" "[6/8] ATS Email Scraper"
Run-WithRetry "scripts/scrape-job-contacts.ts" "[7/8] Job Contact Scraper"
Run-WithRetry "scripts/clean-bad-emails.ts" "[8/8] Clean Bad Emails"

Write-Host "`nFinal stats:" -ForegroundColor Green
npx tsx scripts/stats.ts
