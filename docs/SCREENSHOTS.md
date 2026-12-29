# Optional private screenshots: Workers Free only

No R2, paid storage, paid subscription, or billing activation is needed for
this implementation. Use existing Workers Free with SQLite-backed Durable
Objects. Do not deploy if the account or required service prompts for a paid
plan, billing activation, or new charges. Cloudflare's
[Durable Objects Free limits](https://developers.cloudflare.com/durable-objects/platform/pricing/)
apply across the account; exceeding Free plan limits causes requests to fail,
not an automatic upgrade. Confirm actual plan and spare capacity before launch.

## Limits and protection

- JPEG only, **512 KiB** per image. The app must re-encode the picked image, which
  also strips metadata such as GPS; the server does not strip it. Maximum 3 images per ticket, 6 images per network per UTC day, and
  100 images across all apps per UTC day.
- Since the apps do not share authenticated user accounts, a network quota
  is not a per-person quota. The edge-provided IP is HMAC-hashed with a daily
  salt and a separate secret; no raw IP or device fingerprint is persisted by
  the quota code. Other platform logging is subject to account configuration.
- A global SQLite-backed quota object atomically reserves allowance before
  storage writes. Reservation counts even if subsequent upload or ticket
  delivery fails. A second SQLite-backed object per UTC day caps storage at
  100 images and 50 MiB. Planned live payload at the full 30-day retention is
  about 1.5 GiB, within the 5 GB **account-wide** Free storage allowance if
  adequate capacity remains; actual database overhead and cleanup timing vary.
  Monitor account usage; never upgrade automatically. Rate limit is a separate
  per-location short-window protection, not the global daily limit.
- Screenshots are private. The issue receives a protected download link, not
  image bytes. Images are never forwarded to Gemini, Sheets, analytics, the
  feedback list or the submission receipt. Owner authenticates with a dedicated
  viewer secret; no screenshot access via a public bucket.
- A scheduled Durable Object alarm clears each day shard at 30 days from
  UTC day start. Reads after the retention deadline are refused even if alarm
  cleanup is delayed. Provider backups/PITR may have their own retention.
  If issue delivery fails, attempt deletion of the corresponding objects.
- On quota/storage failure or exhaustion, remove images and submit text.
  Old SDKs and feature-disabled deployments remain text-only. No automatic
  screenshot capture; tell visitors to conceal sensitive information first.

## Isolated preview and production gates

1. Confirm account is on Workers Free, free storage/requests availability, and
   that no paid enrollment is required. Use a separate preview Worker, no
   production domains/routing or existing data. Never configure R2 for this feature.
2. `wrangler.toml` already declares the storage bindings, the migration and
   `ENABLE_SCREENSHOTS`. Screenshots stay off until both secrets below exist.
   The short-window limiter is optional (Wrangler 4.36+; confirm Free plan
   availability first). Without it the daily quotas still apply:
   ```toml
   [[ratelimits]]
   name = "SCREENSHOT_RATE_LIMIT"
   namespace_id = "<unused numeric namespace>"
   [ratelimits.simple]
   limit = 5
   period = 60
   ```
   Use random 32+ character distinct `SCREENSHOT_QUOTA_SECRET` and
   `SCREENSHOT_VIEW_PASSWORD` via secure Worker Secrets; do not print them.
   A restricted **test-only** GitHub token and test-only destination are required.
   The viewer password (user `feedback-admin`) also protects `/sheet`, `/admin`
   and `/api/tickets`, which refuse everyone until it is set. Without complete settings the
   server refuses uploads with `SCREENSHOT_UNAVAILABLE`. For production, follow SECRET_MIGRATION.md
   and confirm existing bindings and actual delivery before merging or release.
3. Verify selected real synthetic photos on the web and actual devices, cancel,
   multi-file picker, compress, preview/remove, locale, invalid files, >3
   images, per-network/global quota and text fallback, offline/retry, owner
   download/401, cleanup and no leakage. Test expiration and quota outage.
4. Update privacy disclosure and app policies before production; explicit
   release approval required. Pause screenshots if Free plan headroom is low.
   Use viewer username `feedback-admin` and dedicated secret; preserve text
   support and other projects. Review existing dashboard access separately.

## App rollout

The SDK is an API client only. Each app builds its own picker, preview and
messages, and re-encodes images itself; see [API.md](API.md). The hosted form
at `/` stays text-only for already released app versions.

## Local tests (no cloud spend)

Run `npm ci`, `npm run test:screenshots`, `node test/local_worker_test.js`
(actual local Workers runtime + SQLite quota/storage DOs; outbound GitHub and
short-window limiter mocked). All use synthetic screenshots and test destinations.
Native build/device and isolated deployed preview checks remain necessary.
