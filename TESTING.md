# Tests and release gate

Run `npm ci` and `npm run verify`. `npm test` runs just the test cases; `verify` is the release check and also validates JavaScript syntax and coverage. The suite uses synthetic data with PGlite (a PostgreSQL engine) and DOM integration tests wired to the actual API handlers. No production database or Google credentials are needed. Test workers receive an explicit OS/platform environment allowlist so Vercel secrets and one-time imports never reach them.

## Coverage

| Area | Checks |
| --- | --- |
| Authentication | Verified Google identities, JWT sessions, membership removal/role changes, CSRF/origin, secure cookies, invalid routes and outages |
| Team and soldier cards | Unit hierarchy, active/status filters, Hebrew ordering/search, family/children, vehicle, weapon, courses/licenses/qualifications, self profile, XSS escaping |
| Events/calendar | Create/edit/delete, attendee scope/active status, date validation, leave/return times, duplicate submissions |
| Tasks | Inclusive daily ranges, overnight and DST boundaries, one-day/series editing, copying and duplicate skipping, conflicts, roster clipboard/fallback, audit history |
| Daily planning | Deduplicated presence and assignments for an Israeli date/time, returns and overnight shifts |
| Loans | Create/transfer/return/lost/stolen/external, photo authorization, WhatsApp links, notes/history, idempotency/version conflicts |
| Inventory/reports/admin | Stock CRUD and quantities, scoped CSV/formula escaping, account and catalog management, read-only member routes, network rollback |
| Profile completion | Real XLSX round trips, matching identities, formula/bad-file rejection, preview before write, blank-only allowlist, scope and atomic rollback |
| Data layer | Transactions including SQL BEGIN/COMMIT/ROLLBACK and client release, optimistic concurrency, retries, scoped reads and deletion cleanup |
| CI reporting | Credential isolation, owner mention/assignment, failed job links, retry deduplication, reporting errors |

Thresholds for server (`api`, `lib`) and shared domain modules (`dist/*-*.js`): **90% lines, 80% branches, 90% functions**. DOM tests exercise `dist/app.js` workflows separately; the coverage percentage does not claim browser rendering coverage. The suite does not contact real Google OAuth or simulate a live military network.

## Every version

`.github/workflows/ci.yml` runs on push, pull requests and manual dispatch, on Node 26 (matching the production runtime). Any syntax error, failing test, process error or coverage regression makes verification fail. JUnit, LCOV and Markdown summaries are uploaded as artifacts for 14 days and appear in the run summary.

`vercel.json` uses `npm run build`. `scripts/build.mjs` first runs the SAME verification suite and thresholds. Assets and database initialization execute only after success. Thus GitHub integrations, manual source deployments and redeploys all run the release checks; a failed build cannot replace the existing production deployment. Previously built deployments promoted without rebuilding are outside this source-build gate; do not promote unverified artifacts.

## Failure reporting

A failed GitHub CI run opens an issue assigned to and mentioning the repository owner, with the commit and failed-job links. Re-running the same commit updates that report. Delivery uses the owner's GitHub notification settings (web/mobile/email). The workflow needs only `contents: read`, `actions: read` and `issues: write` for its separate reporting job; test jobs are read-only and receive no production credentials. Fork PRs have read-only checks and standard failed-check reports, while automatic issue reporting runs for trusted repository branches.

The gate is tested with an intentionally failing test on a separate verification branch, which must fail both GitHub CI and the Vercel preview while the current production alias stays unchanged. Never merge that test into `main`.


## Event movement PDF

Event details include a direct PDF download for commanders, logistics and admins, scoped through the existing authenticated data projection. The report uses bundled Chromium and embedded Hebrew/Latin fonts; HTML is escaped and external browser requests are blocked. The same PDF appends separate pages for registered attendees and the rest of the event-unit team who are not registered, both sorted alphabetically. The non-attendee roster intersects the event hierarchy with viewer permissions, includes only active team members (excluding inactive or unset statuses), and excludes unrelated units even for admins. Tests render real short, empty and multipage PDFs and exercise API authorization, binary downloads and retry behavior. The public Vercel platform flag is preserved in test workers so the bundled browser extracts its AL2023 libraries on Vercel; credential and import variables remain excluded.

