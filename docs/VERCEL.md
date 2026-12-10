# Deploying on Vercel

`vercel.json` + `api/index.js` run the whole app (dashboard, admin, guest pages, API) as one Vercel Function in the Dublin region.
Every path is rewritten to the function, which does its own routing and login, exactly as it does locally.

## Storage: connect Appwrite, or everything is temporary

A Vercel Function has no durable disk. Without a database, Veðurvaki's files live in `/tmp`, private to one function instance and
**lost when the instance is recycled** (minutes to hours, or when it scales out to a second instance).

**With Appwrite connected, everything is kept in the database** and shared by every instance, in one table (`records` in database
`vedurvaki`), one row per record:

| Kept in Appwrite | Collection |
|---|---|
| User accounts (password hashes only, scrypt) | `users` |
| Guests, guest requests, vouchers, outbox, audit log, API keys, webhooks and deliveries, test-lab data | `guests`, `cases`, `vouchers`, … |
| Decisions recorded by duty managers and pushed outcomes/bookings/events (the training data) | `ingest_*` |
| Admin edits to tours, settings, policy, cameras, and the learned thresholds | `_config`, one row per file |

Setup, once:

1. In the Appwrite console → your project → **Overview → API keys → Create API key**. Scopes: `databases.read`, `databases.write`,
   `tables.read`, `tables.write`, `columns.read`, `columns.write`, `indexes.read`, `indexes.write`, `rows.read`, `rows.write`. No expiry, or note the date.
2. On your computer, put these in `.env` and run `node --env-file=.env scripts/appwrite-setup.js`:
   * `APPWRITE_ENDPOINT` — the project's region, e.g. `https://fra.cloud.appwrite.io/v1` (Frankfurt, EU)
   * `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY`
   It creates the database and table (no permissions: only the API key can read them, never a browser) and checks the key works.
   If `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are still in `.env`, it also copies existing accounts across; passwords keep working.
3. In Vercel → Environment Variables, set the same three `APPWRITE_*` variables (mark the key **Sensitive**), and `CRON_SECRET` (any long
   random string). Vercel then calls `/api/cron/nightly` at about 03:30 UTC each day, which erases guest data past the retention period and
   retrains the cancellation thresholds (set `AUTO_TRAIN=0` to skip training). On the Hobby plan Vercel may run it at any time within that hour.
   The `SUPABASE_*` variables are no longer used and can be removed.
4. Redeploy. The red "Temporary storage" banner in admin disappears. If Appwrite cannot be reached, admin shows "Database not reachable" and
   unsaved changes are retried on the next request.

How it behaves: each request first pulls rows changed since the instance's last pull (at most once a second), and the request's own changes
are saved before the response is sent, in batches of 100 (the Free plan's limit). A change made on one instance is seen by others within
about a second. Two people editing the *same* config file (e.g. tours) at the same moment: the last save wins. Deleted records keep only an
empty tombstone row, so erased guest data is really gone. Guest names, phone numbers and emails are stored in Appwrite: keep the project in
the Frankfurt (EU) region and add Appwrite to your data-processing records (Appwrite offers a DPA).

Moving existing data from a Docker install: `node --env-file=.env scripts/store-push.js` (or `npm run store:push`) uploads `data/store`,
`data/ingest` and the config files. A Docker server can use Appwrite too with `STORE_BACKEND=appwrite`; `STORE_BACKEND=local` turns it off.

## Deploy

1. In Vercel: **Add New → Project → import the GitHub repository** (`Einar-Karl/Ve-urvaki`). Framework preset: *Other*. No build command, no output directory.
2. **Environment variables** (Project → Settings → Environment Variables). On Vercel the app refuses to serve the dashboard or admin until a password exists:
   * `DASHBOARD_PASSWORD` (required), `ADMIN_PASSWORD` (recommended)
   * `VEDURVAKI_UA` e.g. `Vedurvaki/0.4 you@example.com` (MET Norway requires it)
   * `OPENMETEO_API_KEY` for commercial use; `DATA_MODE=demo` to force demo data
   * `MESSAGING_MODE`, `TWILIO_*`, `RESEND_API_KEY`, `EMAIL_FROM`, `BOKUN_*` as in `.env.example`
   * `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY`, `CRON_SECRET` to keep data (see above)
   * `PUBLIC_BASE_URL` is optional: guest links fall back to the project's production URL
3. Deploy. Check `/healthz` (open) and log in at `/` with user `arctic` (or `DASHBOARD_USER`).

## Limits
* Function duration is capped at 30 s (the forecast fetches several sources in parallel with 8–15 s timeouts, and results are cached per instance for 10 minutes).
* The first request after idle is a cold start (a few seconds).
* Camera snapshots on a private network (VPN) cannot be reached from Vercel; use cameras with a public HTTPS address behind a login, or the Docker setup.
