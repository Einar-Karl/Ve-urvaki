# Deploying on Vercel

`vercel.json` + `api/index.js` run the whole app (dashboard, admin, guest pages, API) as one Vercel Function in the Dublin region.
Every path is rewritten to the function, which does its own routing and login, exactly as it does locally.

## Storage: connect Supabase, or everything is temporary

A Vercel Function has no durable disk. Without a database, Veðurvaki's files live in `/tmp`, private to one function instance and
**lost when the instance is recycled** (minutes to hours, or when it scales out to a second instance).

**With Supabase connected, everything is kept in the database** and shared by every instance:

| Kept in Supabase | Table |
|---|---|
| User accounts | `vv_users` (docs/sql/users.sql) |
| Guests, guest requests, vouchers, outbox, audit log, API keys, webhooks and deliveries, test-lab data | `vv_records` (docs/sql/storage.sql), one row per record |
| Decisions recorded by duty managers and pushed outcomes/bookings/events (the training data) | `vv_records`, collections `ingest_*` |
| Admin edits to tours, settings, policy, cameras, and the learned thresholds | `vv_records`, collection `_config`, one row per file |

Setup, once:

1. In Supabase → **SQL Editor**, run [docs/sql/users.sql](sql/users.sql) and [docs/sql/storage.sql](sql/storage.sql).
2. In Vercel → Environment Variables, set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (mark the key **Sensitive**; it stays on the server).
3. Set `CRON_SECRET` (any long random string). Vercel then calls `/api/cron/nightly` at about 03:30 UTC each day, which erases guest data past
   the retention period and retrains the cancellation thresholds (set `AUTO_TRAIN=0` to skip training). On the Hobby plan Vercel may run it
   at any time within that hour.
4. Redeploy. The red "Temporary storage" banner in admin disappears. If Supabase cannot be reached, admin shows "Database not reachable" and
   unsaved changes are retried on the next request.

How it behaves: each request first pulls rows changed since the instance's last pull (at most once a second), and the request's own changes
are saved before the response is sent. A change made on one instance is seen by others within about a second. Two people editing the *same*
config file (e.g. tours) at the same moment: the last save wins. Deleted records keep only an empty tombstone row, so erased guest data is
really gone. Guest names, phone numbers and emails are now stored with Supabase: choose an EU region for the project and add Supabase to your
data-processing records.

Moving existing data from a Docker install: `node --env-file=.env scripts/store-push.js` (or `npm run store:push`) uploads `data/store`,
`data/ingest` and the config files. A Docker server can use Supabase too with `STORE_BACKEND=supabase`; `STORE_BACKEND=local` turns it off.

## Deploy

1. In Vercel: **Add New → Project → import the GitHub repository** (`Einar-Karl/Ve-urvaki`). Framework preset: *Other*. No build command, no output directory.
2. **Environment variables** (Project → Settings → Environment Variables). On Vercel the app refuses to serve the dashboard or admin until a password exists:
   * `DASHBOARD_PASSWORD` (required), `ADMIN_PASSWORD` (recommended)
   * `VEDURVAKI_UA` e.g. `Vedurvaki/0.4 you@example.com` (MET Norway requires it)
   * `OPENMETEO_API_KEY` for commercial use; `DATA_MODE=demo` to force demo data
   * `MESSAGING_MODE`, `TWILIO_*`, `RESEND_API_KEY`, `EMAIL_FROM`, `BOKUN_*` as in `.env.example`
   * `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` to keep data (see above)
   * `PUBLIC_BASE_URL` is optional: guest links fall back to the project's production URL
3. Deploy. Check `/healthz` (open) and log in at `/` with user `arctic` (or `DASHBOARD_USER`).

## Limits
* Function duration is capped at 30 s (the forecast fetches several sources in parallel with 8–15 s timeouts, and results are cached per instance for 10 minutes).
* The first request after idle is a cold start (a few seconds).
* Camera snapshots on a private network (VPN) cannot be reached from Vercel; use cameras with a public HTTPS address behind a login, or the Docker setup.
