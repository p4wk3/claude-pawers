# Supabase / Postgres / PostgREST

## sb-1 — CLI 2.112–2.115 creates local DB without table GRANTs
Symptom: after `supabase db reset` PostgREST returns `42501 permission denied` (app may show generic "not found").
Cause: anon/authenticated/service_role get only TRUNCATE/REFERENCES/TRIGGER; 2.98.2 was fine.
Fix: pin CLI to CI version (`npx supabase@<ver>`); quick fix `GRANT ALL ON ALL TABLES/SEQUENCES/FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;`.
Tags: supabase, postgres, local-dev, permissions · verified: 2026-11

## sb-2 — DB test suite green while every DB test skipped
Symptom: all tests pass, vitest `tests` time ~0.7 s instead of ~8–10 s.
Cause: tests start with `if (!healthy) return`; failed health probe = silent skip.
Fix: compare test time and skip count, make probe fail loudly; curl REST after `db reset` before trusting a run.
Tags: testing, vitest, supabase, ci · verified: 2026-11

## sb-3 — PostgREST stale schema cache after manual DDL
Symptom: `PGRST204: Could not find the '<col>' column of '<table>' in the schema cache`.
Cause: DB restored from dump lacks event triggers `pgrst_ddl_watch`/`pgrst_drop_watch`.
Fix: `NOTIFY pgrst, 'reload schema'` after DDL; install both triggers (check `select evtname from pg_event_trigger`); curl new column after deploy.
Tags: postgrest, postgres, migrations, deployment · verified: 2026-10

## sb-4 — Restore from Supabase Cloud drops REVOKEs on SECURITY DEFINER functions
Symptom: sensitive RPCs callable by anon after restore.
Cause: functions get default PUBLIC execute plus direct grants.
Fix: after restore audit `has_function_privilege('anon', oid, 'execute')`; re-apply REVOKE/GRANT in one transaction (try with ROLLBACK first); anon `rpc/...` must return 42501.
Tags: postgres, security, backup-restore · verified: 2026-11

## sb-5 — Self-hosted: CORS must be handled at the gateway
Symptom: generic login failure; only OPTIONS in proxy log, nothing in service logs.
Cause: GoTrue rejects `apikey` in preflight, storage-api sends no CORS headers.
Fix: answer OPTIONS and add CORS headers in reverse proxy; test `curl -i -X OPTIONS <api>/auth/v1/verify -H "Origin: …" -H "Access-Control-Request-Headers: apikey, authorization, content-type"`.
Tags: supabase, self-hosting, cors, caddy · verified: 2026-09

## sb-6 — supabase/postgres image: roles without passwords, objects owned by supabase_admin
Symptom: services loop on `password authentication failed`; `db push` fails `permission denied for schema public`.
Cause: anything in /docker-entrypoint-initdb.d overrides role setup; db push runs as postgres.
Fix: set role passwords in own init script mounted elsewhere; create DBs and apply migrations as supabase_admin via psql in one transaction with the schema_migrations row; `db push --dry-run` only to list missing.
Tags: supabase, self-hosting, docker, migrations · verified: 2026-09

## sb-7 — Storage file mode: hand-copied files served as application/octet-stream
Symptom: images download instead of display; sizes match.
Cause: Content-Type comes from `user.supabase.*` xattrs.
Fix: set xattrs after moving; use `tar --xattrs`; check response Content-Type.
Tags: supabase, storage, backup-restore · verified: 2026-09

## sb-8 — Gateway /health says ok before backend is up
Symptom: right after restore a check shows total mismatch, which looks like data loss.
Cause: reverse proxy answers /health itself.
Fix: wait on each service's own health (`/auth/v1/health` etc.), retry first fetch.
Tags: supabase, health-checks, backup-restore · verified: 2026-09

## sb-9 — Dumping Supabase Cloud: IPv6-only DB host, storage list is one level deep
Symptom: pg_dump cannot connect on IPv4; download fetches 4 of 100 files yet reports OK.
Cause: `db.<ref>.supabase.co` has no A record; list API returns bucket root only.
Fix: use session pooler (address from dashboard Connect); take file list from `storage.objects`; fail hard on count mismatch.
Tags: supabase, backup-restore, ipv6 · verified: 2026-09

## sb-10 — Windows reserves port ranges used by `supabase start`
Symptom: `bind: An attempt was made to access a socket in a way forbidden by its access permissions`.
Cause: Hyper-V excluded ranges (e.g. 54132–54335, also 3000).
Fix: `netsh interface ipv4 show excludedportrange protocol=tcp`; move ports in config.toml/.env locally, do not commit. If only one already-running port is excluded (e.g. the API gateway), a throwaway TCP proxy container on a free port reaches it without reconfiguring the stack.
Tags: supabase, windows, local-dev, nextjs · verified: 2026-11

## sb-11 — Test cleanup with hundreds of ids in one `.in()` fails silently
Symptom: later test runs fail with unrelated errors (e.g. "already assigned" unique violations); the `afterAll` cleanup threw nothing.
Cause: the PostgREST filter travels in the URL; hundreds of UUIDs exceed the URL length limit, the delete errors and nobody checks it.
Fix: delete in chunks (~50 ids per `.in()`), assert `error` is null, and sweep leftovers once by a name prefix.
Tags: supabase, postgrest, testing, vitest · verified: 2026-12
