# Caddy, DNS, TLS, Cloudflare

## web-1 — Caddy auto-HTTPS: DNS before site block; moving live domain hits old server
Symptom: Let's Encrypt NXDOMAIN, fallback to ZeroSSL, no cert for ~10 min; or challenge lands on old server.
Cause: block added before DNS exists; resolvers cache old A record for the TTL.
Fix: new name: DNS, `nslookup name 1.1.1.1`, then block (`caddy reload --force` if stuck). Live domain: cert via DNS-01 first, or switch DNS, wait TTL, then block; keep old server serving.
Tags: caddy, dns, tls, deployment · verified: 2026-09

## web-2 — Cloudflare proxy (orange cloud) blocks ACME
Symptom: curl exit 60; `Cannot negotiate ALPN protocol "acme-tls/1"`; zone `pending` with `activation_failure_reason: unresolvable`.
Cause: Cloudflare answers the challenge; registrar NS still old.
Fix: DNS-only while issuing; if proxied later use SSL Full (strict), never Flexible (redirect loop); check zone status via API.
Tags: cloudflare, caddy, traefik, tls, dns · verified: 2026-09

## web-3 — Loose pattern edit corrupts Caddyfile
Symptom: `ambiguous site definition`.
Cause: `example.com {` also matched `staging.example.com {`.
Fix: anchor at line start with newline; always `caddy validate` before `caddy reload`; keep a copy.
Tags: caddy, config-editing · verified: 2026-09

## web-4 — Single-file bind mount must be edited in place
Symptom: container keeps old Caddyfile after change.
Cause: `mv`/replace creates new inode.
Fix: write into existing file (`tee`, `cat >`), validate, reload; create `import`ed snippet files before reload.
Tags: docker, caddy, bind-mounts · verified: 2026-10
