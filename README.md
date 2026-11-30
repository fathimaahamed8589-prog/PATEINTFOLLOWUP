# Patient Procedure Tracking & Follow-up Management System

A secure, mobile-friendly Progressive Web App (PWA) for a dermatology & cosmetology clinic: daily register, procedure/session tracking,
**automatic follow-up reminders**, payments, WhatsApp click-to-send, monthly analytics and Excel/PDF reports.

## 1. Technology stack (and why)
| Layer | Choice | Reason |
|---|---|---|
| Server | Node.js 22 + Express | One language end-to-end, easy to host anywhere |
| Database | SQLite (WAL) on a **persistent server disk** | Real server-side database, transactional, zero admin; ideal for a single clinic. Not browser storage — iPhone and laptop see the same records |
| Auth | scrypt password hashes, server-side sessions (HttpOnly + SameSite=Strict cookie), login throttling, CSRF header | No third-party dependency holding patient data |
| Frontend | Vanilla JS PWA (installable on iPhone/iPad/desktop), Chart.js | No build step; fast on phones |
| Reports | ExcelJS, PDFKit | Excel, PDF, CSV exports |
| Hosting | Docker (Render / Railway / Fly.io / any VPS) | HTTPS provided by the host |

**Honest trade-off:** SQLite on a hosted disk is *your* database server, not a managed cloud database like Supabase/RDS. Daily snapshots are
automatic (last 30 kept) but live on the same disk — **download a copy regularly** (Admin → Backups) or mount an off-site backup.
If the clinic grows to many concurrent users, the data layer (`server/db.js`, `service.js`) can be moved to PostgreSQL.

## 2. Database structure
`patients` (unique `P00001` IDs, consent) → many `treatments` (one per procedure course: planned/completed sessions, package, status) →
many `visits` (every clinic visit: type, session no., amount, payment mode, next visit) → `followups` (auto-created per next visit: scheduled date,
reminder date, status, reason, expected return) → `followup_log` (full contact history).
Also `users` (roles), `sessions`, `procedures` (dropdown list, custom entries allowed), `settings`, `audit_log`.
Balance = package amount − sum of payments on that course.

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
npm start            # http://localhost:3000
npm test             # end-to-end API tests
```
Login is **off by default** (the app opens straight to the dashboard). To turn the sign-in screen and roles back on, set `REQUIRE_LOGIN=true` (first login `admin` / `ChangeMe@123`, forced change).  The app starts with an **empty** database — no sample data is ever generated.
**Upgrading an old database that still has the former sample patients:** run `npm run purge-demo` (dry run), then `npm run purge-demo -- --apply` (backs up first; deletes only records whose name *and* mobile exactly match the old samples). Older installs may also still have `doctor` / `reception` users (password `Demo@12345`) — disable or reset them in Admin → Users.

## 6. Deploy
* **Render:** connect the repo → uses `render.yaml` (Docker + 5 GB disk at `/data`); set `ADMIN_PASSWORD`.
* **Any Docker host:** `docker build -t clinic . && docker run -p 3000:3000 -v clinicdata:/data -e ADMIN_PASSWORD='…' clinic`
* Put it behind HTTPS (hosts do this automatically). On iPhone/iPad: open in Safari → Share → *Add to Home Screen*.

Environment: `PORT`, `DATA_DIR`, `BACKUP_DIR`, `BACKUP_KEEP` (30), `CLINIC_TZ` (Asia/Kolkata), `ADMIN_PASSWORD`.

## 7. Roles
**Admin** everything · **Doctor** patients, analytics, reports, deletions · **Staff** registration, daily entry, follow-ups only.

## 8. Privacy (India – DPDP Act 2023) — what is built in, what is on you
Built in: consent captured per patient, role-based access, audit log of sign-ins/views/exports/changes, server-side storage, session expiry,
export & erasure (admin delete), HTTPS-only cookies in production, no patient data cached by the service worker, no third-party analytics.
Your responsibility: use HTTPS hosting in an Indian/approved region, strong unique passwords, remove ex-staff accounts, keep an off-site backup,
display a privacy notice to patients, and obtain legal advice on retention periods and breach reporting.
