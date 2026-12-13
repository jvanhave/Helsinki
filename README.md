# ShopSheet

Digital repair orders for small truck, trailer and reefer repair shops (built for shops
handling **under ~100 units a quarter**). Techs write the job at the truck, **with or without
signal**. Owners get clean invoices, customer reports and a unit history.

> "ShopSheet" is a working name. It lives in one constant (`PRODUCT_NAME` in
> `src/components/AppProvider.tsx`) plus the manifest/metadata. Check trademark availability before launch.

| Board | Job editor | Dark mode | Desktop |
|---|---|---|---|
| ![board](docs/screenshots/04-board.png) | ![editor](docs/screenshots/03-job-editor.png) | ![dark](docs/screenshots/09-dark.png) | ![desktop](docs/screenshots/10-desktop.png) |

## What it does

| Area | What a shop gets |
|---|---|
| **Job sheet** | Customer & unit, complaints with cause/correction, one-tap services, labor & timer, parts, inspection checklist, photos, recommendations, customer signature |
| **Workflow** | Open → Completed → Invoiced → (auto) Filed. VIN + meter reading required before Completed (mileage for trucks, engine hours for reefers, optional for trailers), invoice # before Invoiced, signature when the job asks for it. **Enforced by the database**, not just the UI |
| **Works offline** | Jobs save on the phone first and sync when there's signal. Photos and signatures queue on the device. If two people edit the same job, changes are **merged field by field** instead of overwritten |
| **VIN** | Barcode scanning on Android *and* iPhone (native detector or a self-hosted WebAssembly reader), check-digit validation (49 CFR 565), auto-decode of year/make/model via NHTSA vPIC when online |
| **Paperwork** | Invoice description (shop shorthand like `r&r ds brk chamber` → "Removed and replaced driver side brake chamber.") and a customer service report PDF with signature |
| **Customers & units** | Built automatically from jobs; per-customer labor rates; DOT annual-inspection due dates (12 months, 49 CFR 396.17) |
| **Multi-shop** | Any owner can sign up and create a shop; roles **owner / admin / tech**; add techs with a temporary password; disable access instantly |
| **Settings** | Labor rate, parts markup, shop-supplies % and cap, sales tax (parts/labor), auto-file days, signature default, service presets. Prices are **frozen onto each job** when it starts |

## Architecture

```
Next.js 15 (App Router, static client pages)  ──►  Supabase (Postgres + Auth + Storage + Realtime)
  src/lib/store.ts     offline-first job store (localStorage) + optimistic-lock sync + 3-way merge
  src/lib/files.ts     IndexedDB upload queue for photos / signatures
  public/sw.js         service worker: caches app pages + assets so the app opens offline
  src/app/api/team     the only server code: team management with the service-role key
supabase/migrations    schema, row-level security, workflow triggers, storage policies
```

### Security model (all enforced in Postgres)
* Every row has a `shop_id`; RLS shows only shops where the user has an **active** membership.
* Techs can't change pricing/presets, set labor rates, delete/restore, or edit/reopen invoiced jobs:
  guarded by triggers, so calling the REST API directly doesn't get around them.
* No `DELETE` policies: "delete" is a soft delete (`deleted_at`), undoable by an admin.
* Storage paths are `<shop_id>/<job_id>/…` and policies check membership of that shop.
* Job numbers are assigned per shop by the database; each save bumps `version` (optimistic locking).

`tests/integration/db.test.ts` proves these rules against a real Supabase stack.

## Run it locally

Requires Node 20+, Docker.

```bash
npm install
npm run db:start          # local Supabase in Docker; prints the URL and keys
cp .env.example .env.local  # fill in the local URL, anon key and service-role key
npm run db:reset          # apply migrations
npm run dev               # http://localhost:3000, then "New shop? Create an account"
```

## Tests

```bash
npm test                  # unit tests: pricing, VIN, workflow gates, merge, write-up
npm run test:db           # security & workflow rules against local Supabase
                          # (needs SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in env)
npm run build && npm start &
BASE=http://localhost:3000 npm run test:e2e   # full browser run incl. offline + two-device merge
```

## Deploy (Vercel + Supabase)

1. Create a **new** Supabase project, then open **SQL Editor → New query**, paste
   `supabase/production-setup.sql` and run it once. Run `supabase/verify-production.sql`
   and confirm every row says `true`. (CLI alternative: `supabase link` + `supabase db push`.)
2. In Supabase **Auth → URL configuration**, set the Site URL to your domain and add
   `https://YOUR_DOMAIN/reset` as a redirect URL (password reset emails). Configure SMTP for production email.
3. In Vercel, set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` (server-only), then deploy.

### Moving Helsinki's existing records over
The old app kept each job as a JSON blob in a `jobs` table. Its shape is close to `JobData` in
`src/lib/types.ts` (complaints/labor/parts/checklist). A one-off script can map old rows into a
new shop. Do this against a copy first. Not built yet: it needs read access to the old database.

## Known limits / next steps
* **Not built yet (planned stage 4–5):** AI write-ups, QuickBooks sync, remote signing by SMS,
  DOT reminder messages, Stripe billing. Sign-up is open and free right now. Add billing or an
  invite gate before marketing it.
* Voice typing uses the browser's speech recognition (needs signal on most phones). The app points
  techs to the keyboard's mic key, which works offline on iOS/Android.
* VIN decode needs signal; a scanned/typed VIN is still validated offline.
* Admins can add an *existing* account to their shop by email without that person confirming.
* The offline cache is per device and per browser; clearing site data before sync loses unsynced edits.
