# Metavoice CRM

Call center CRM, live at **https://metavoice.cloud**. Agents submit sales, managers and directors approve them, and the rest of the app covers reports, team, clients and DIDs, attendance, leave, HR interviews, chat, invoicing and accounting.

## Stack

| Part | Tech | Folder |
|---|---|---|
| API | NestJS 10, Prisma 5, PostgreSQL | `apps/api` |
| Web | Next.js 14 (app router), React 18, Tailwind | `apps/web` |
| Shared enums and constants | TypeScript package `@crm/shared` | `packages/shared` |

It is a pnpm + Turborepo monorepo. Node 20+ and pnpm 9+ are required.

## Run it locally

```bash
pnpm install
pnpm --filter @crm/shared build        # web and api import the built package

# API: copy apps/api/.env.example to apps/api/.env and fill it in, then
cd apps/api
npx prisma migrate deploy               # create the tables
npx ts-node prisma/seed.ts              # admin user (ADMIN / SEED_ADMIN_PASSWORD) and default settings
pnpm dev                                # http://localhost:4000/api

# Web: copy apps/web/.env.example to apps/web/.env.local, then
cd apps/web
pnpm dev                                # http://localhost:3000
```

After editing anything in `packages/shared`, run `pnpm --filter @crm/shared build` again.

## Roles

`ADMIN > DIRECTOR > MANAGER > AGENT`

- **Manager types:** Floor Manager, QA Manager, HR Manager, Accountant
- **Agent types:** Closer, Verifier, Self Closer, Fronter

Admins, directors and HR managers form the "HR desk" (attendance and everyone's leave). The rules live in `apps/api/src/common/utils/staff-policy.ts` (enforced) and `apps/web/src/lib/roles.ts` (what the UI shows).

## Sale pipeline

```
agent submits             -> PENDING
QA/Floor manager approves -> APPROVED          QA/Floor manager rejects -> DISAPPROVED
director/admin approve    -> FINAL_APPROVED    director/admin reject    -> FINAL_DISAPPROVED
agent cancels on entry    -> AGENT_REJECTED
```

Only QA Managers and Floor Managers act on the first stage (`isSaleReviewer` in staff-policy.ts and lib/roles.ts); directors and admins only on the final stage. Everyone else sees the Approvals queues read-only.

When a sale is decided, its DID, client and rate are frozen onto the record (`sale_*` columns), so reports keep the values that applied at the time. Agents and managers see DID codes only; directors and admins also see client names and rates.

## Verticals

Medicare, Final Expense, Auto, Other and any vertical added later live in the `verticals` table, managed by Admin (CRM Management > Verticals) and Director (Clients > Verticals). Up to 10, "Other" included. That one list feeds the New Sale pills and colours, client and DID campaigns, the Sales Report filter, the Approvals edit form, the dashboard chart, and the Vertical Type / Campaign options of the Sale and Client forms. Sales, clients and DIDs store the vertical's name, so a rename is carried over to them; a vertical in use can only be turned off, not deleted. Code: `apps/api/src/modules/verticals`, `apps/web/src/lib/verticals.ts`, `components/admin/VerticalsManager.tsx`.

## Interviews (HR)

HR desk only (Admin, Director, HR Manager), under Interviews in the sidebar. Code: API `modules/interviews`, web `components/interviews`.

- **Schedule:** HR enters the candidate (contact, CNIC, background, salary, source), attaches the CV (stored under `UPLOAD_DIR/cv`) and picks the form, date and time (Pakistan time), mode, location or link and interviewer. With an email on file the candidate gets an invitation through Resend; the trail records whether it was sent.
- **Walk-in:** a candidate who came without an appointment starts as "Waiting" on a walk-in form.
- **During the interview:** HR fills the role's form (answers by type: short or long text, rating 1 to 5, yes/no, pick one, number), an overall rating, remarks and a result (Selected, On hold, Rejected). Answers save as a draft; Complete needs the result and the required questions. The questions are copied onto the interview, so later edits to the form do not change past interviews.
- **Reschedule / Book again** (counts reschedules, can email the new time), **No-show**, **Cancel** (can email the candidate), **Resend email**, **Called**, notes, delete.
- **Trail:** every step (scheduled, emails, reminder, called, rescheduled from and to, arrived and how late, answers saved, completed, notes) with who and when. A candidate's earlier interviews are listed too.
- **30 minute reminder:** a job runs every minute (`interview-reminders.service.ts`); for an interview starting within 30 minutes it notifies the HR managers only (not Admin or Director), with a bell notification and a popup (`InterviewReminder`, mounted in `AppLayout`) showing the phone, WhatsApp and "I Called Them". The popup is pushed over the socket (`modules/live/user-events.ts`) and also fetched on load.
- **Interview Forms tab:** one form per role (Medicare, Final Expense, Auto, General Agent, Manager / Team Lead, plus walk-in versions are seeded by the migration). HR adds, removes, reorders and edits questions; a form already used is turned off instead of deleted.

## Billing & Payments

argroup's Invoicing & Payments ported to the call center (2026-11-14). Director and Admin only, US dollars, and separate from Accounting (nothing posts to the ledgers there). Code: API `modules/invoices` (and `modules/invoicing` for the Revenue Report), web `components/invoices`.

**Clients and lines (2026-11-16).** A *line* is what used to be a client: it is connected to a DID and keeps its rate, billing cycle, opening balance and its own invoices (one invoice bills one line), and sales, reports, approvals and batch imports work line by line. A *client* (`Company`, table `companies`) groups 3 or 4 lines into **one ledger**: Clients Ledgers lists clients, shows every line's invoices, and payments are recorded against the client, so one payment can settle invoices of several lines. In the database a line is still the `clients` table (so everything after the DID is untouched) with `companyId` and `lineName`; its `companyName` is the full label, "Centerfield Inbound", kept in step when the client or line is renamed. Lines are managed on the Clients page (New Client, New Line, Add Line, Edit; a line can move to another client while no payment is recorded on its invoices). API: `/companies` for clients, `/clients` for lines; in `/invoices`, ledger, payment and opening-balance routes take the client's id, invoice creation, unbilled sales and invoice due work per line (`lineId`).

- **Nothing is invoiced automatically.** Each client's billing clock starts at its first manager-approved sale (or first final-approved sale, per "Billing Starts After"); the first period lasts "Billing Starts After (Days)", every later one "Cycle (Days)". When a period ends with approved sales not invoiced yet, the directors and admins get an "Invoice due" notification (daily job at 00:15 US Eastern and on start-up, `invoice-scheduler.service.ts`; each period is announced once via `clients.cycleNotifiedThrough`).
- **Billing cycle (per line)**: runs on calendar days from the day the line was added, whether or not sales were approved in it; a period with no approved sales has nothing to invoice. **Next Invoice Date** on a line (for a client moved here mid cycle) sets the day its next invoice falls due; the cycle runs on from it. The Clients page shows each line's next invoice date.
- **Invoices Due** (sidebar): lines whose period has ended with sales still to invoice, plus drafts. **Create Invoice / New Invoice**: pick the client and sale dates, tick the final-approved sales to bill (only ones not invoiced yet are listed, each at its frozen rate, editable), add a discount or a + / − adjustment, then Save Invoice (issued) or Save as Draft. A sale can be on one non-cancelled invoice only; cancelling or deleting an invoice frees its sales.
- **Clients Ledgers**: per client the account history (period aware, opening balance brought forward), invoices, payments, and a Sales tab showing every final-approved sale as Invoiced / On a draft / Not invoiced with its invoice number and date. Receive Payment and Apply credit follow argroup: a payment belongs to the client, allocations put cash plus an optional discount against invoices, invoice totals are always rebuilt from the allocations, and money beyond the invoices is an Advance (credit) or a Bonus (kept). The opening balance is an OPENING invoice, set from the client's right-click menu or the client form.
- **Invoicing Details**: every issued invoice with balance and how it stands today (not due, overdue, partially paid, paid).
- **Invoice PDF**: the invoice sums the sales up by vertical, and **Annexure A** lists every sale it bills (customer, phone, sale date, state, vertical, rate) with a total that ties to the invoice. Agent names are not printed.
- **Revenue Report**: the Laravel report (expected, confirmed, invoiced by client, agent and vertical).

## WhatsApp Inbox (Accounting from WhatsApp)

Added 2026-12-03. **Free only**: nothing paid may ever be added (user's rule). Admin, Accountant and Director (sidebar: WhatsApp Inbox).

- **The link** runs in its own process, `apps/api/src/wa-worker.ts` (PM2: `metavoice-wa`, memory cap 300 MB, low CPU priority), so the CRM never waits on WhatsApp or the AI. It signs in to a **spare** WhatsApp account as a linked device (Baileys; QR scan in Inbox › Settings) and reads only the chats and groups linked there; other chats are dropped unread (only chat names are kept, to choose from). Session files: `WA_SESSION_DIR` (server: `/var/lib/metavoice-crm/wa-session`). The CRM and the worker talk through the `app_settings` table.
- **What counts:** in a linked chat, a picture, PDF or message whose first word (a caption's, for files) is **Meta**. Anything else, including "Skip", is ignored.
- **Reading:** Gemini's free tier reads each item (flash, then flash-lite when the first's free limit is used up), then Groq's free tier as an optional backup (pictures and text). One item at a time, about 9 a minute; when every free limit is used up items wait and are read later. Keys are entered in Inbox › Settings (stored in `app_settings`).
- **Proposal:** memory first (the account, cash or bank account and party used the last time for that payee), else the AI's guess; possible duplicates (same file, or same payee, amount and date) are flagged. Code: `modules/inbox/inbox-core.ts`.
- **Review → Draft → Post:** edit or split in the Inbox, **Add** creates a Draft voucher (temporary `DRAFT-` number, attachment kept, not in reports or the Transactions list), **Post** gives it its real number (`AccountingService.vouchersPost`), **Send back** removes the draft. The voucher type follows the Accounting rule: cash account → CPV/CRV, bank → BPV/BRV, no cash or bank → JV. Foreign amounts go in at the item's rate (vouchers are in PKR).
- **Questions** ("Meta balance of Ahsan", ledger PDF, last entries, totals, cash and bank, P&L PDF, top expenses, creditors, debtors, search, trial balance PDF, pending, client outstanding from Billing): only in chats with "Can ask questions" on. The AI only says what was asked; numbers come from posted vouchers (`modules/inbox/inbox-ask.ts`).
- **Tests:** `apps/api/test/inbox.e2e.mjs` (local test DB only): `bash test/reset-db.sh`, `npx nest build`, start the API on 4100, then `node test/inbox.e2e.mjs`.

## Where things live

### API (`apps/api/src`)

- `main.ts`, `app.module.ts`: bootstrap and module list
- `modules/<feature>/`: one folder per feature, each with a `*.controller.ts` (routes), `*.service.ts` (logic) and `*.module.ts`
  - `auth`, `users`, `customers` (sales and approvals), `clients` (clients and DIDs), `reports`, `dashboard`
  - `attendance`, `leaves`, `working-days`, `interviews`, `chat`, `notifications`, `files`
  - `crm` (form builder and role changes), `invoices` (Billing & Payments), `invoicing` (Revenue Report), `accounting`
- `common/`: auth guards, decorators, the response wrapper (`{ success, data }`), and utils for time zones, validation and staff policy
- `prisma/schema.prisma`: the database schema; `prisma/migrations/`: its history

Every route is under `/api` and needs a Bearer token, except `POST /api/auth/login` and `POST /api/auth/refresh`. Controllers opt in with `@UseGuards(JwtAuthGuard, RolesGuard)` and `@Roles(...)`.

### Web (`apps/web/src`)

- `app/(auth)/login`: login page
- `app/(dashboard)/<role>/<page>/page.tsx`: one thin route file per role and page, each rendering a component from `components/`
- `components/<area>/`: the actual screens (`sales`, `admin`, `reports`, `dashboard`, `attendance`, `leaves`, `interviews`, `chat`, `crm`, `invoices`, `accounting`, `profile`)
  - `components/layout/`: `AppLayout` (role routing), `Sidebar`, `RefreshButton`
  - `components/ui/`: shared building blocks: `PageChrome` (page title, teal filter bar, buttons, pager), `DataTable` (gold-header table), `StyledSelect`, `PillSelect`, `Toast`
- `lib/`: `api.ts` (axios with token refresh), `roles.ts`, `format.tsx`, `palette.ts` (all colours), `socket.ts`
- `hooks/useAutoRefresh.ts`: refetches a page every 10 s, on notifications, on tab focus and when the refresh button is pressed; a hidden tab does not poll and catches up when shown. On screens without it (settings and forms) the refresh button reloads the page
- `lib/live.ts` + API `modules/live/sales-events.ts`: any write to a sale pushes a `sales_changed` tick over the chat socket (websocket), and screens using `useAutoRefresh(..., { sales: true })` (dashboard, reports, approvals, my sales, sidebar counts) refetch at once
- `hooks/useIdleLogout.ts`: signs a tab out after 20 minutes without mouse, keyboard, scroll or touch activity
- `lib/avatar.ts`: profile photos. The browser shrinks the picture and sends it to `PUT /api/profile/avatar`; the API keeps it under `UPLOAD_DIR/avatars` (users.avatar holds the file name) and serves it at `/api/files/avatar/:name`. The sidebar, Profile and chat all use it

### UI conventions

The look follows argroup.cloud: Aptos text, Faster One page titles, the teal pill filter bar, gold table headers.

The agent's New Sale page (`components/sales/NewSalePage.tsx`) is laid out from CRM Management > Sale Form: sections become cards, Width sizes each field, Textarea fields become the large boxes at the bottom of their card, and the Vertical Type options become the pills. Change the form there, not in code. To build a new list page, copy `components/sales/MySalesPage.tsx`: `PageShell` + `PageHeader` + `FilterBar` + `DataTable` + `Pager`. Use `StyledSelect` for form dropdowns.

## Deploying

The app runs on the argroup VPS (`ssh argroup-vps`), next to argroup.cloud. Never touch the `ca-firm-*` processes there.

- Code: `/var/www/callcenter-crm-v2`, PM2 processes `metavoice-api` (port 4100) and `metavoice-web` (port 3100), behind nginx
- Secrets: `apps/api/.env` and `apps/web/.env.production` on the server only
- Uploads (chat files, profile photos, candidate CVs): `UPLOAD_DIR` in `apps/api/.env`
- Email (forgot password codes, interview invitations) goes through Resend: set `RESEND_API_KEY` in `apps/api/.env` (optional `RESEND_FROM_EMAIL`, default noreply@metavoice.cloud, and `RESEND_FROM_NAME`), then `pm2 restart metavoice-api`. The sending domain must be verified in Resend. Without a key the forgot password page says it is not set up

To deploy, push to `main`, then on the server:

```bash
cd /var/www/callcenter-crm-v2
git fetch origin && git reset --hard origin/main
pnpm install --frozen-lockfile
pnpm --filter @crm/shared build
cd apps/api && npx prisma generate && npx prisma migrate deploy && rm -rf dist tsconfig.tsbuildinfo && npx nest build
cd ../web && npx next build
pm2 restart metavoice-api metavoice-web
```

Start Next with `node_modules/next/dist/bin/next start -p 3100` and never add `-H 127.0.0.1`.

### Encryption at rest

- Personal fields, names, chat messages, WhatsApp texts, AI keys and uploaded files are encrypted with AES-256-GCM. Passwords use Argon2id.
- The 256-bit master key is in `/etc/metavoice/master.key` on the server (root only, mode 600). `MASTER_KEY_FILE` can point elsewhere. The API and the WhatsApp worker refuse to start without it.
- **Keep an offline copy of the key** (password manager). Without it the data, the files and the encrypted backups cannot be read by anyone, including us. Never commit it or paste it into chat.
- Search on encrypted fields works through a keyed index (`searchIdx`): customers and candidates match whole name words or the full phone or CNIC. Users are filtered after decrypting, so partial matches still work there.
- Data stored before encryption: `node dist/scripts/encrypt-existing.js` from `apps/api` (safe to run again; it only does what is left).

Backups are encrypted with the same key, so a plain dump never touches the disk:

```bash
cd /var/www/callcenter-crm-v2/apps/api
URL=$(grep -E '^DATABASE_URL=' .env | cut -d= -f2- | tr -d '"' | sed 's/?schema=[^&]*//')
pg_dump --format=custom "$URL" | node dist/scripts/crypt-file.js encrypt - /var/backups/metavoice/metavoice_$(date +%Y%m%d_%H%M%S)_<reason>.dump.enc
# restore: node dist/scripts/crypt-file.js decrypt <file>.dump.enc /root/restore.dump && pg_restore ... /root/restore.dump
```

TLS: Let's Encrypt RSA-3072 certificate, renewed by certbot through `/var/www/letsencrypt` (nginx serves `/.well-known/acme-challenge/` on port 80). HSTS is on.
