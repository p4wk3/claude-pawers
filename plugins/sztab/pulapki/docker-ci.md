# Docker, CI/CD, deployment, Next.js builds

## dk-1 — Next.js bakes NEXT_PUBLIC_* at build; static pages need backend at build
Symptom: one image cannot serve test and prod; `Failed to collect page data … payloadInitError`; `Couldn't find any 'pages' or 'app' directory` in monorepo.
Cause: build-time inlining; static generation queries backend; root .dockerignore excludes the app.
Fix: NEXT_PUBLIC_* as build ARGs per env; builder stage with `--network=host` + DB URL, or `force-dynamic`; Dockerfile and .dockerignore per app.
Tags: nextjs, docker, build, monorepo, payload · verified: 2026-10

## dk-2 — next/image refuses private IPs (Next.js 16)
Symptom: all images gone, `/_next/image` 400, log `resolved to private ip`.
Cause: backend reached via extra_hosts → private IP.
Fix: `images.dangerouslyAllowLocalIP` behind env flag for self-hosted; build remotePatterns from backend URL env.
Tags: nextjs, docker, images, networking · verified: 2026-10

## dk-3 — GitHub Actions blocked: local build and ship
Symptom: Actions jobs never start (billing).
Fix: `docker build --target runner` with same build-args, revision label, sha tag; `docker save | gzip -1 | ssh host docker load`; deploy script falls back to local tag; test with `docker run` + health endpoint first.
Tags: docker, github-actions, ci-cd, deployment · verified: 2026-11

## dk-4 — GHCR on servers needs classic PAT
Symptom: pull denied with fine-grained token; CI push denied to hand-created package.
Cause: fine-grained tokens unsupported; package not linked to repo.
Fix: classic PAT `read:packages` on servers; for CI push use PAT secret or link package to repo.
Tags: ghcr, github-actions, docker · verified: 2026-10

## dk-5 — Coolify API traps
Symptom: 302 to /login (looks like bad token); old redirect still active after change.
Cause: trailing slash in base URL; multiline fields need base64; custom_labels not regenerated.
Fix: strip slash, base64 multiline fields, PATCH labels separately, redeploy. Built-in www redirect is 302.
Tags: coolify, traefik, api, deployment · verified: 2026-09

## dk-6 — Coolify does not deploy on push without public webhook
Symptom: push to main, production Last-Modified unchanged; deployments `is_webhook=false`.
Fix: trigger `GET /api/v1/deploy?uuid=<id>&force=true` and verify Last-Modified, or expose only /webhooks/ and check GitHub "Recent Deliveries".
Tags: coolify, ci-cd, webhooks · verified: 2026-09

## dk-7 — daemon.json log limits only for new containers; distroless "out of memory"
Symptom: old containers still grow logs; `unable to open database file: out of memory (14)`.
Cause: log-opts apply at create; data dir not owned by container UID.
Fix: `docker compose up -d --force-recreate`, check LogConfig via `docker inspect`; chown data dir to UID (e.g. 65532); debug from sibling container (no shell inside).
Tags: docker, logging, sqlite, permissions · verified: 2026-11

## dk-8 — Container calling host's public IP hangs (no hairpin NAT)
Symptom: request from VM/container to own public URL hangs 20–135 s, nothing in target logs.
Cause: DNAT matches only external interface.
Fix: map name to private IP (`extra_hosts`, /etc/hosts) or use private IP; connect timeouts in probes.
Tags: networking, nat, docker, proxmox · verified: 2026-10
