# Patient Procedure Tracking & Follow-up Management System

A secure, mobile-friendly Progressive Web App (PWA) for a dermatology & cosmetology clinic: daily register, procedure/session tracking,
**automatic follow-up reminders**, payments, WhatsApp click-to-send, monthly analytics and Excel/PDF reports.

## 1. Technology stack (and why)
| Layer | Choice | Reason |
|---|---|---|
| Server | Node.js 22 + Express | One language end-to-end, easy to host |
| Database | **PostgreSQL on Neon (free plan)** | Real hosted database, not browser storage — iPhone and laptop see the same records. Free to start, upgradeable later with no code change |
| Local development | PGlite (real Postgres engine, in-process) | Runs with no account when `DATABASE_URL` is not set. **Refuses to start in production without `DATABASE_URL`**, so data can never silently go to a throwaway disk |
| Frontend | Vanilla JS PWA (installable on iPhone/iPad/desktop), Chart.js | No build step; fast on phones |
| Reports | ExcelJS, PDFKit | Excel, PDF, CSV exports |
| Hosting | Render free web service (Docker) | Free; sleeps when idle (first open of the day ~30 s) |

## 2. Database structure
`patients` (unique `P00001` IDs, consent) -> many `treatments` (one per procedure course: planned/completed sessions, package, status) ->
many `visits` (every clinic visit: type, session no., amount, payment mode, next visit) -> `followups` (auto-created per next visit: scheduled date,
reminder date, status, reason, expected return) -> `followup_log` (full contact history).
Also `users`, `sessions`, `procedures` (dropdown list, custom entries allowed), `settings`, `audit_log`. Tables are created automatically on first start.
Balance = package amount - sum of payments on that course.

**Backups:** Neon keeps a short point-in-time history on the free plan. Download a full copy regularly (Admin -> Backup & export); the dashboard
warns when the last download is over 10 days old. A paid Neon plan gives longer history.

## 3. How reminders work
1. Saving a visit/registration with a **next visit date** creates a follow-up: `reminder_date = next visit − 7 days` (configurable in Admin).
2. Nothing runs on a timer that can silently fail: every time the app opens (and every 5 min) the server **computes** from the follow-up table:
   *7-day reminder* (reminder date ≤ today < visit), *due today*, *overdue* (visit date passed, still open).
3. They appear as a banner on every page, a badge on the Follow-ups menu, the dashboard, the calendar and (if allowed) a device notification.
4. Contacting a patient (status, reason, expected return, reschedule) is logged. When the patient next visits, the open follow-up is closed automatically.
5. **WhatsApp**: button builds a personalised message → you review/edit → it opens WhatsApp (`wa.me`) and *you* press send. Nothing is ever sent automatically.
   True background push when the app is closed and automated WhatsApp Business API sending are future upgrades (they need a push/WhatsApp provider account).

## 4. Daily workflow
Open → banner + dashboard show who to call → **Daily Register**: pick/search patient (or add new inline) → procedure, session, amount, mode →
tap a next-visit chip (+2 weeks, +1 month…) → Save (reminder scheduled) → **Follow-ups**: Update contact → **Analytics** monthly.

## 5. Run locally
```bash
npm install
npm start            # http://localhost:3000  (empty local development database)
npm test             # end-to-end API tests (real Postgres engine)
```
Login is **off by default** (the app opens straight to the dashboard). Set `REQUIRE_LOGIN=true` to turn the sign-in screen and roles back on
(first login `admin` / the `ADMIN_PASSWORD` you set, default `ChangeMe@123`, forced change). The app starts **empty** — no demo data.

## 6a. Deploy on Vercel (uses `api/index.js` + `vercel.json`)
In the Vercel project: Settings -> Environment Variables -> add `DATABASE_URL` (your Neon connection string, ideally the *pooled* one) -> Redeploy.
Note: Vercel's free Hobby plan is for non-commercial use; a clinic should check Vercel's terms / use Pro.

## 6. Deploy free (Neon + Render)
1. **Neon:** create a free account at neon.com -> new project -> copy the *connection string* (starts with `postgresql://`).
2. **Render:** New -> Blueprint -> select this repo (uses `render.yaml`, free plan). When asked, paste the connection string as `DATABASE_URL`
   (and optionally `ADMIN_PASSWORD`). Never put the connection string in the code or chat.
3. Open the Render address. Admin page shows a QR code to share. iPhone: Safari -> Share -> Add to Home Screen.

Environment: `DATABASE_URL` (required in production), `PORT`, `CLINIC_TZ` (Asia/Kolkata), `ADMIN_PASSWORD`, `REQUIRE_LOGIN`, `PG_POOL_MAX` (5).

## 7. Roles
**Admin** everything · **Doctor** patients, analytics, reports, deletions · **Staff** registration, daily entry, follow-ups only.

## 8. Privacy (India – DPDP Act 2023) — what is built in, what is on you
Built in: consent captured per patient, role-based access (when login is on), audit log of views/exports/changes, server-side storage,
export & erasure (admin delete), HTTPS-only cookies in production, no patient data cached by the service worker, no third-party analytics.
Your responsibility: use HTTPS hosting in an Indian/approved region, strong unique passwords, remove ex-staff accounts, keep an off-site backup,
display a privacy notice to patients, and obtain legal advice on retention periods and breach reporting.
