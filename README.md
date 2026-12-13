# Client Radar

My own client finding machine. It finds businesses that need a brand designer, reads their websites for emails and Instagram, scores how good a fit they are, writes the pitch in my voice, and runs the email outreach with follow ups while I sleep.

**What it does**

- **Find clients**: a free OpenStreetMap search (no key), Google Maps businesses (optional, needs billing), AI web search (new openings, rebrands, launches), public "need a designer" posts, or a CSV import.
- **Reads every website**: finds emails (even on /contact pages), Instagram, LinkedIn, X, and spots signals like an old footer, a Wix site, no HTTPS or a "coming soon" page.
- **Scores and pitches**: Gemini scores each lead 0 to 100 and writes an email, two follow ups and a DM, pointing to the right case study.
- **Email on autopilot**: sends from my Gmail inside a time window with a daily cap. Follow ups go out in the same thread and stop as soon as someone replies or the email bounces.
- **DM sprint**: Instagram, LinkedIn and X don't allow automated cold DMs, so it copies the DM and opens the chat. I paste and hit send.
- **Instagram warm leads**: comments, DMs and story replies from my account in one inbox, with AI reply drafts.
- **Pipeline**: new, queued, contacted, replied, on a call, won. Notes, a do not contact list and CSV export.

## Stack

Static front end (`public/`) plus one Vercel serverless function (`api/router.js`) and a Postgres database (Supabase). Tables create themselves on first run. GitHub Actions runs `/api/cron` every hour, which handles discovery, scoring, sending and reply checks.

## Deploy (one time)

1. **Vercel**: go to vercel.com/new, import this repo, leave the framework as **Other**, and deploy.
2. **Database**: in the Vercel project, open **Storage**, then **Create Database**, then **Supabase**, and connect it to this project (the free plan is fine).
3. **Env vars**: in **Settings > Environment Variables**, add:
   - `APP_PASSWORD`: the password you'll use to log in
   - `CRON_SECRET`: any long random string
   
   Then redeploy (Deployments > ⋯ > Redeploy).
4. **Log in** at your Vercel URL and follow the checklist in **Settings** (Gemini key, Google Maps key, Gmail, Instagram).
5. **Autopilot**: in this GitHub repo, go to **Settings > Secrets and variables > Actions** and add `APP_URL` (your Vercel URL, no trailing slash) and `CRON_SECRET` (the same value as in Vercel). Then run the **Autopilot** workflow once from the Actions tab.

Optional: drop `NeueHaasGrotesk-Roman.woff2` and `NeueHaasGrotesk-Medium.woff2` into `public/fonts/`. Without them it falls back to Inter Tight.

## Safety rails

- A daily send cap and a sending window in the prospect's time zone
- Follow ups stop when someone replies or the email bounces
- An opt out line on first emails, plus a do not contact list
- Autopilot sending is **off** by default, so I review leads until I trust it
- Keys live in the database or in Vercel env vars and never reach the browser
