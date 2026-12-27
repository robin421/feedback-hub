# Optional private screenshots

This change is disabled by default, including in existing deployments. Text-only
feedback continues without R2 or new credentials. Screenshots are user-selected,
never automatic. The browser compresses JPEG/PNG/WebP to JPEG (max 1600 px
long edge, 1 MiB per image, 3 images; 12 MiB maximum source image). It strips
normal source metadata through canvas re-encoding. Ask users to remove private
information before sending; never attach bank statements, health records, IDs,
payment credentials or other sensitive customer data.

The Worker validates count, body size, encoding and JPEG markers, rate-limits
uploads, and writes screenshots to private R2. Before every write an atomic, global SQLite-backed Durable Object reserves a daily allowance: 6 images per network and 100 images system-wide, reset at midnight UTC. The 1 MiB/image maximum and 30-day lifecycle bound planned steady-state uploads to roughly 3 GiB, not a billing guarantee (expiration is asynchronous and free allowance is account-wide). Reservations are counted even if upload or ticket delivery later fails. Text-only feedback is unaffected. No raw IP or device identifier is stored in the quota: the IP is HMAC-hashed with a date and separate secret. As these apps do not share a login, a network quota is not an authenticated per-person quota; users sharing a network share the allowance. It only sends protected links
to the existing GitHub issue. No image bytes go to Gemini, Sheets, the feedback
list, analytics or the form success receipt. If GitHub rejects an attachment
ticket, the Worker attempts to remove the stored objects and returns a retryable
error; an R2 lifecycle rule covers abandoned objects. The owner must authenticate
before downloading, even if the issue is public. The attachment URL is not a
credential.

## Staging first; do not turn on production until tested

1. Create a dedicated private R2 bucket, e.g. `feedback-hub-screenshots`, with
   public access and public development URL disabled. Configure lifecycle
   expiration after 30 days for prefix `screenshots/`. Check storage/operations
   limits and any billing-account requirements before activation; free tier is
   not an unconditional cost guarantee.
2. In an isolated preview Worker, add the binding `FEEDBACK_SCREENSHOTS` to the
   bucket, a rate-limit binding `SCREENSHOT_RATE_LIMIT` with an unused namespace
   ID (initial 5 requests per 60 seconds per key per location), a SQLite-backed Durable Object binding `SCREENSHOT_QUOTA`, a separate random 32+ character secret `SCREENSHOT_QUOTA_SECRET`, and a secret
   `SCREENSHOT_VIEW_PASSWORD` (random 32+ character ASCII password kept in the
   owner's password manager). Use a restricted GitHub token for a **test-only**
   repository, not any production app or existing public customer repository.
3. Use a compatible Wrangler version or configure bindings in the dashboard;
   the existing Wrangler 3 config remains unchanged. Example syntax for a
   compatible current Wrangler (do not blindly copy the namespace):
   ```toml
   [[r2_buckets]]
   binding = "FEEDBACK_SCREENSHOTS"
   bucket_name = "feedback-hub-screenshots"

   [[ratelimits]]
   name = "SCREENSHOT_RATE_LIMIT"
   namespace_id = "<unique numeric namespace ID>"
   [ratelimits.simple]
   limit = 5
   period = 60

   [[durable_objects.bindings]]
   name = "SCREENSHOT_QUOTA"
   class_name = "ScreenshotQuota"

   [[migrations]]
   tag = "screenshot-quota-v1"
   new_sqlite_classes = ["ScreenshotQuota"]
   ```
   Append `ENABLE_SCREENSHOTS = "true"` to existing preview `[vars]` after
   all bindings/secret are ready. Without all required config, feature is
   hidden and direct upload is refused. Short-window rate limiting is per location; daily quotas are globally enforced by the Durable Object, fail closed on quota errors; monitor R2 usage and set a billing alert if available.
4. Verify web and each SDK on actual devices: select from existing photos,
   cancel, choose multiple files, compress, preview/remove, switch locale,
   reject >3 images, test 6/network and 100/global quotas across concurrent requests, simulate offline and a storage/API failure, retry without
   losing input, submit text only, and open the protected issue link. Confirm
   401 without auth, successful owner-only download, and no attachment bytes
   in GitHub/Sheets/Gemini or public routes. Confirm old embedded clients don't
   show a dead picker.
5. Before enabling production, update the site's privacy disclosure (purpose,
   retention, storage, optional upload) and review policies for affected APPs.
   H5 uses locally compiled static CSS rather than third-party runtime CSS scripts. Explicitly approve the production bucket, access
   configuration and release. Use username `feedback-admin` and the secret
   password to open protected links; don't put the password in links, issues,
   frontend code, chat or SDK. If the feature needs to be paused set the flag
   to false; the existing text flow continues. Restore secure viewer access
   before requesting retained screenshots.
6. R2 lifecycle expiration is asynchronous. Confirm actual deletion and
   keep preview/production buckets separate.

## SDK rollout

- Web and React Native system-browser-based clients: the updated H5 form
  becomes available when server config is enabled.
- Android: update the copy-paste Kotlin SDK; the system document picker returns
  selected content URIs via a platform Fragment, no extra broad storage
  permission. Requires Android API 21+ for multiple-file chooser. Test Activity
  rotation/cancellation and existing application-specific minSdk/compileSdk.
- iOS: update Swift SDK so WKWebView opts in; verify photo picker on real iOS,
  including prior SDKs. No automatic capture.
- Flutter: add dependencies with the app's current toolchain using
  `flutter pub add webview_flutter_android file_picker`; update
  `feedback_hub.dart`. The Android controller handles file chooser with a
  user-driven system picker, iOS uses WKWebView. No automatic capture.
- Older embedded SDKs remain text-only until the client is updated; server
  deployment by itself does not upgrade installed apps.

## Tests

`node test/screenshots_test.js` uses synthetic data and in-memory R2/GitHub
mocks; never sends a production ticket. `node test/screenshots_browser_test.cjs`
requires Playwright + Chromium (with `CHROMIUM_PATH` optional); it uses
synthetic canvas pixels and intercepted network calls, and verifies select,
compress, preview, delete, count limit, retry, text UI and language changes.
Run `node test/screenshot_quota_test.js` for concurrent reservations, daily reset and HMAC tests. Run `node test/local_worker_test.js` after `npm ci` for actual local Workers runtime, SQLite Durable Object and emulated R2; GitHub and short-window rate limiter are mocked. Run actual device and isolated staging upload tests before enabling the flag.

At baseline 33942ba, existing `npm test` fails 2 of 10 checks because the
preceding source commit deliberately removed minimum-text-length and AI spam
discard behavior while leaving old expectations. This change does not alter
that policy or silently weaken test expectations.
