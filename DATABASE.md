# Application database

All authoritative application data is stored in the connected Neon PostgreSQL database. `DATABASE_URL` stays server-side. Vercel runs `scripts/initialize-loans.mjs` at build time to create missing tables, bootstrap memberships once and verify both Neon HTTP and PostgreSQL pool connectivity. It never drops data.

- `app_records` holds versioned people, events (including attendance and leaves), stock, users, catalogs and unit definitions. Records have a unit scope and soft deletion prevents stale browser imports from resurrecting removed data.
- `app_clock` serializes application mutations in transactions. Client edits include per-record versions, so stale updates return HTTP 409. Mutations include operation identifiers to make retries safe.
- `app_operations` tracks completed operations. `app_migrations` records one-time migrations.
- `equipment_loans` holds equipment, image bytes and the complete signed loan history. `loan_team_members` is synchronized transactionally when people change.

Authentication checks Google-verified email against the current `users` records. `AUTH_USERS_JSON` seeds access once, rather than overriding later admin changes. Admins manage memberships and license/course/weapon-certification catalogs in the application. A soldier account must reference an existing person in its assigned unit. Removing a person revokes their soldier account and removes their participation and leave references. Existing loan history is retained.

On the next login from each browser containing `misgeret-v1`, the client imports records that its authenticated account is authorized to manage. The original browser copy is retained. Existing full database records and deleted records are never overwritten by legacy imports. Partial roster-only people are enriched from the browser copy. Legacy demo user roles never create access rights. Each browser records a digest of its completed import and reports the imported/skipped counts. If import fails, no completion marker is written and the browser data remains available for retry. Fresh browsers load only database data, without generated demo people/events/stock.

For manual SQL reads, filter `app_records` by `kind` and `NOT deleted`, then inspect the `data` JSONB column. Application writes should go through authenticated `/api/data` and `/api/loans` to preserve authorization, versions, roster synchronization and history.

Validation: `npm test` includes PostgreSQL-compatible PGlite transactions, scoped access, rollback, stale edits, idempotence, migration, authenticated APIs and two independent browser clients. Production builds also verify the connected database. Interactive production CRUD still requires a legitimate Google login.
