# Deploying on Vercel

`vercel.json` + `api/index.js` run the whole app (dashboard, admin, guest pages, API) as one Vercel Function in the Dublin region.
Every path is rewritten to the function, which does its own routing and login, exactly as it does locally.

## Storage: add a Neon database or everything is temporary

A Vercel Function has no durable disk. Without a database, Veðurvaki writes to `/tmp`, private to one function instance and
**lost when the instance is recycled** (minutes to hours, or when it scales out). The admin page shows a red banner while that is the case.

**Fix: set `DATABASE_URL` to a Neon Postgres connection string** (free plan is enough to start).
1. neon.tech → create a project, region closest to Dublin (e.g. `eu-central-1` Frankfurt or `eu-west-2` London). In Vercel you can instead use *Storage → Neon*, which sets `DATABASE_URL` for you.
2. Copy the **pooled** connection string. In Vercel → Environment Variables add `DATABASE_URL` (mark it Sensitive) and redeploy.
3. Nothing else: the tables `vv_store` and `vv_files` are created on first request.

What is then kept in the database: user accounts, guests, cases, vouchers, outbox, audit log, API keys, webhooks, **and** the tours, settings,
policy, cameras, learned thresholds and the ingest log (outcomes/bookings), which are copied to `vv_files` after each change.

How it works and what to know:
* Each request loads the latest records, and the response is held until its writes are in the database. If a save fails the caller gets **503** and nothing is kept.
* Two requests changing the *same record* at the same moment: the last one wins. Different records never collide.
* The ingest log and config files are stored as whole files, so two instances appending to the ingest log in the same second can lose one line. Fine for a few departures per day; not for bulk imports (use `scripts/import-csv.js` from one place).
* Each request reads every row, which is fine for thousands of records. The audit log, outbox, `idempotency` and `webhook_deliveries` only grow: the retention job does not run on Vercel, so prune them from time to time.
* Nightly training and the retention job still do not run on Vercel (no background timers). Run `train` from the admin page.
* Neon's free plan suspends the database after 5 idle minutes; the first request after that takes about a second longer.

| | Without `DATABASE_URL` | With `DATABASE_URL` |
|---|---|---|
| Dashboard, guest pages, risk model | works | works |
| Accounts, guests, cases, decisions, audit | lost on recycle | kept |
| Tours/settings/policy/cameras edits, ingest log | lost on recycle | kept |

For Arctic Adventures' real use you can alternatively run the Docker setup (`docker compose up -d`) on a host with a disk, with or without a database.

## Deploy

1. In Vercel: **Add New → Project → import the GitHub repository** (`Einar-Karl/Ve-urvaki`). Framework preset: *Other*. No build command, no output directory.
2. **Environment variables** (Project → Settings → Environment Variables). On Vercel the app refuses to serve the dashboard or admin until a password exists:
   * `DASHBOARD_PASSWORD` (required), `ADMIN_PASSWORD` (recommended)
   * `VEDURVAKI_UA` e.g. `Vedurvaki/0.4 you@example.com` (MET Norway requires it)
   * `OPENMETEO_API_KEY` for commercial use; `DATA_MODE=demo` to force demo data
   * `MESSAGING_MODE`, `TWILIO_*`, `RESEND_API_KEY`, `EMAIL_FROM`, `BOKUN_*` as in `.env.example`
   * `PUBLIC_BASE_URL` is optional: guest links fall back to the project's production URL
3. Deploy. Check `/healthz` (open) and log in at `/` with user `arctic` (or `DASHBOARD_USER`).

## Limits
* Function duration is capped at 30 s (the forecast fetches several sources in parallel with 8–15 s timeouts, and results are cached per instance for 10 minutes).
* The first request after idle is a cold start (a few seconds).
* Camera snapshots on a private network (VPN) cannot be reached from Vercel; use cameras with a public HTTPS address behind a login, or the Docker setup.
