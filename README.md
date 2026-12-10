# Veðurvaki

Weather-risk operations dashboard for tour operators in Iceland (demo client: *Arctic Adventures*).
It estimates the chance that each departure in the next 72 hours is cancelled or changed, ranks a
decision queue by deadline and risk, suggests recovery actions with the revenue impact, and shows
the last 30 days of weather against each tour's cancellation thresholds.

Built to be an **add-on to other programs**: weather, road and booking data come in through
pluggable connectors and an ingest API ([docs/ADDONS.md](docs/ADDONS.md)).

## Run

Node 20+, no dependencies.

```sh
npm start             # http://localhost:8080 (live data, falls back to labelled demo data if offline)
npm run demo          # force demo data (presenting without internet)
npm run check         # ping every data source and print the result
npm run train         # learn per-tour cancellation thresholds from recorded decisions
npm run report        # shadow-mode scorecard: model vs. duty managers
npm test              # 87 tests
npm run appwrite:setup  # create the Appwrite database once
npm run store:push    # copy local data into Appwrite
npm run openapi       # regenerate docs/openapi.json
docker compose up -d --build   # production-style run (see .env.example)
```

**Vercel:** connect Appwrite (`APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY`, then `npm run appwrite:setup` once) and all data, accounts included, is kept in the database; without it storage there is temporary. See [docs/VERCEL.md](docs/VERCEL.md).

**Making it real for Arctic Adventures: follow [docs/SETUP-ARCTIC.md](docs/SETUP-ARCTIC.md).**
Pages: dashboard `/`, **admin `/admin`**, guest page `/g/<private link>`. Guest flow: [docs/GUEST-FLOW.md](docs/GUEST-FLOW.md). Other programs: [docs/PARTNER-API.md](docs/PARTNER-API.md).

**Software companies connecting an existing system:** [docs/INTEGRATION.md](docs/INTEGRATION.md) (API v1, webhooks, OpenAPI contract [docs/openapi.json](docs/openapi.json)).
**What data is connected, how precise it is, and what remains:** [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md).
Opening `index.html` directly (no server) still works with the built-in synthetic model.

**Presenting it:** press **Hermun** in the top bar (or open `/?hermun`, `/?hermun=en` for English): a 10-step walkthrough of a storm day on the real dashboard. Nothing is saved or sent.

**Testing phase:** leave `OPENMETEO_API_KEY` empty to use free Open-Meteo (non-commercial). The forecast then refreshes every 30 min and the map grid every 2 h to stay inside the free daily limit.

## What is real and what is not

| | |
|---|---|
| Weather forecast | **Live** from Open-Meteo (ECMWF, ICON, GFS, **DMI HARMONIE 2 km**) + MET Norway when reachable, per tour meeting point, including **visibility**; badge shows "Beint" |
| Map | **Mapbox** tiles (Leaflet) with a national wind grid, tours coloured by risk, cameras; needs `MAPBOX_TOKEN` (public `pk.` token) |
| Integration API v1 | Built: scoped keys, OpenAPI 3.1, signed webhooks with retries, idempotency, rate limits ([docs/INTEGRATION.md](docs/INTEGRATION.md)) |
| Waves, history (30 d), aurora Kp, station readings | Live (Open-Meteo Marine/ERA5, NOAA, Icelandic Met Office, Vegagerðin stations) |
| Road closures | Live from Vegagerðin (no key); a closed linked road forces "cancel" |
| Official warnings | CAP 1.2 connector built; orange/red warnings over a meeting point raise the cancel chance. Needs `WARNINGS_CAP_URL` (feed to confirm with the Met Office) |
| Daylight | Sunrise, sunset and hours of the trip in the dark, per meeting point |
| Guest flow (rebook / other tour / voucher / refund) | Built; EN/DE/IS; SMS via Twilio, email via Resend; **dry-run until `MESSAGING_MODE=live`** |
| Admin page, partner API keys | Built |
| Logins | Login page and sign-up page (/signup). First account = admin (needs `SETUP_CODE`), later sign-ups wait for admin approval (admin → Notendur). Accounts persist in Appwrite with the rest of the data when the `APPWRITE_*` settings are set (docs/VERCEL.md); `DASHBOARD_PASSWORD` still works as a fallback login |
| Cameras | Built: link-outs to public cameras (Vegagerðin, Met Office) and a safe snapshot relay for **your own** cameras ([docs/CAMERAS.md](docs/CAMERAS.md)). No open-licence Icelandic camera feed was found to embed |
| Bookings | **Live from Bókun** when keys are set; else pushed CSV/API snapshots; else demo numbers |
| Test lab (admin → Prófun) | Fake Bókun bookings and guests, plus a one-click run of the guest flow with a virtual phone. Fake guests are never messaged; switches itself off once real Bókun keys are set |
| Tour list | `config/tours.json`: ships with example tours (`"demo": true`) |
| Decisions | Duty managers record them in the dashboard with the forecast on screen |
| Cancellation thresholds | Manual `limits` per tour, then **learned nightly** from recorded decisions |
| Bókun write-back (moving bookings, promo codes, refunds), revenue-recovery rates | **Not built / placeholder.** A person acts on the admin "To do" list |

If no weather provider is reachable the server serves clearly labelled demo data (`Sýnigögn`);
`?mode=live` disables the fallback.

> Built in a sandbox with no outbound access to these providers. Parsing, signing, fusion, fallback,
> learning and auth are covered by tests, but **the live calls have not yet been exercised**.
> `npm run check` on the real server is step 7 of the setup guide.

## Structure

```
index.html            dashboard · admin.html admin · guest.html guest page
src/                  front end (classic scripts: data → model → live → views → main) + styles.css
server/index.js       static files + JSON API
server/api-v1.js      versioned integration API (openapi.js = the contract)
src/map.js            Leaflet + Mapbox map (falls back to the SVG outline)
src/vendor/leaflet/   Leaflet 1.9.4 (BSD-2), vendored
server/services/cameras.js  camera registry + SSRF-safe snapshot relay
server/connectors/    one file per data source (openmeteo + models, metno, openweather, imo, vegagerdin, noaa, bokun, twilio, resend)
server/services/      forecast fusion, history, bookings, roads, observations, learning, cases (guest flow), messaging, guests, policy, keys, health, ingest, demo
server/lib/           http client, cache (stale-on-error), regions, tour sites, time helpers, store + Appwrite sync (remote.js, appwrite.js)
config/               tours.json, cameras.json (edit), thresholds.json (written by training), stations.json
Dockerfile, docker-compose.yml, .env.example   deployment
fixtures/             synthetic demo data (npm run fixtures regenerates)
scripts/              check-connections, train, report, import-csv, make-fixtures
test/                 node:test suite
docs/SETUP-ARCTIC.md  step-by-step go-live guide
docs/GUEST-FLOW.md    guest messaging, rebooking, vouchers, refunds
docs/PARTNER-API.md   API for other programs and operators
docs/VERCEL.md        deploying on Vercel, Appwrite storage, nightly cron
docs/CAMERAS.md       public cameras, own cameras with open-source tools, privacy
docs/ADDONS.md        how to add connectors
docs/INTEGRATION.md   for software companies: API v1, webhooks, checklist
docs/DATA-SOURCES.md  status and precision of every data source, what remains
```

## Data sources and licences

Open-Meteo (CC BY 4.0; free for non-commercial use only, commercial use needs a paid key) ·
MET Norway Locationforecast (CC BY 4.0 + NLOD, credit required) · NOAA SWPC (public domain) ·
Icelandic Met Office open observations API · Vegagerðin DATEX II · Mapbox (map tiles, paid above the free tier) · Leaflet (BSD-2) · Bókun API (terms at bokun.io/api-terms). Required attributions are
shown in the page footer automatically.
