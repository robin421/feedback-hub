# Sheet configuration migration (pre-release gate)

This change deliberately removes committed deployment-specific credentials, document IDs,
webhook URLs and view links. Existing Google Sheets, Feishu and Tencent integration
routes are unchanged. Missing Tencent credentials disable that route rather than
falling back to a committed token; missing view links are not rendered.

**Do not merge/deploy to the production Worker until the following gate has passed.**
No binding or deployment changes have been made by this branch.

1. Confirm the currently active Worker, account, environments and which sheet
   integrations are actually enabled. Record only binding names and configured/not
   configured; never capture or print values. Confirm the existing Google/GitHub
   delivery destinations remain the intended private resources.
2. With the owner in the authenticated Cloudflare dashboard, configure the existing
   active values through Worker Secrets (or dashboard encrypted secret bindings).
   If a name is currently a plain variable, plan the conversion during the approved
   release window; do not delete it until its replacement is verified. For cloud
   CLI use `wrangler secret put NAME --name WORKER_NAME` through secure interactive
   input, never paste values into chats, source, shell command arguments, logs or PRs.
   The CLI command can immediately create/deploy a Worker version; use an isolated
   preview and explicit production release approval first.
3. Binding names:
   - `GOOGLE_SHEET_WEBHOOK_URL`, `GOOGLE_SHEET_VIEW_URL` (if Google channel used)
   - `TENCENT_DOCS_TOKEN`, `TENCENT_DOCS_FILE_ID`, `TENCENT_DOCS_SHEET_ID`,
     `TENCENT_DOCS_VIEW_URL` (if Tencent channel used)
   - `FEISHU_WEBHOOK_URL` (only if already used)
   - Preserve existing `GEMINI_API_KEY`, `GITHUB_TOKEN`, repo routing and existing
     unrelated bindings. Use test-only destinations and authentication in preview.
4. Run `npm test`, `npm run test:screenshots` and the browser test. Old text-only
   submissions must continue when screenshots are disabled. Confirm preview tickets
   reach a test GitHub issue and the expected test sheets. Never write test rows into
   live customer data without authorization.
5. Before enabling screenshots, complete [SCREENSHOTS.md](SCREENSHOTS.md), separately
   verify the Workers Free plan and quota/storage bindings; do not enable any paid services, check access and privacy notices,
   and verify on real supported client versions. Keep the flag off otherwise.
6. Previously committed credentials may persist in Git history. Owner should review
   and rotate/revoke with a separately approved cutover; no automatic history rewrite
   or credential rotation. Existing public sheet/dashboard access needs separate
   access-control review; it does not expose screenshot bytes or links via this change.

For rollback, retain the prior deployment and coordinate its compatible configuration;
do not restore committed secrets to source. Validate delivery after migration and rollback.
