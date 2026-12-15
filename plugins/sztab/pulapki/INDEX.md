# Pitfall index

One line per entry: `id | file | tags | title`. Grep this file by technology or tag, then read only the matching entries (`grep -A6 '^## <id>' <file>`).

ag-1 | agenci-narzedzia.md | claude-code, subagents, git, worktrees | Worktree subagents start from session start commit or main
ag-2 | agenci-narzedzia.md | browser-automation, chrome, playwright, testing | Background tab throttles timers in browser tests
ag-3 | agenci-narzedzia.md | claude-in-chrome, playwright, browser-automation, testing | Claude in Chrome loses typed text and clicks on local dev apps
ag-4 | agenci-narzedzia.md | mcp, designsync, claude-code | DesignSync get_file truncates at ~192 KB silently
ag-5 | agenci-narzedzia.md | claude-code, subagents, git, worktrees | Subagent worktree isolation covers only the session's repo, not another repo
ag-6 | agenci-narzedzia.md | prettier, nextjs, formatting | `prettier` CLI silently skips paths containing `(app)` or `[id]`
web-1 | caddy-dns-tls.md | caddy, dns, tls, deployment | Caddy auto-HTTPS: DNS before site block; moving live domain hits old server
web-2 | caddy-dns-tls.md | cloudflare, caddy, traefik, tls, dns | Cloudflare proxy (orange cloud) blocks ACME
web-3 | caddy-dns-tls.md | caddy, config-editing | Loose pattern edit corrupts Caddyfile
web-4 | caddy-dns-tls.md | docker, caddy, bind-mounts | Single-file bind mount must be edited in place
dk-1 | docker-ci.md | nextjs, docker, build, monorepo, payload | Next.js bakes NEXT_PUBLIC_* at build; static pages need backend at build
dk-2 | docker-ci.md | nextjs, docker, images, networking | next/image refuses private IPs (Next.js 16)
dk-3 | docker-ci.md | docker, github-actions, ci-cd, deployment | GitHub Actions blocked: local build and ship
dk-4 | docker-ci.md | ghcr, github-actions, docker | GHCR on servers needs classic PAT
dk-5 | docker-ci.md | coolify, traefik, api, deployment | Coolify API traps
dk-6 | docker-ci.md | coolify, ci-cd, webhooks | Coolify does not deploy on push without public webhook
dk-7 | docker-ci.md | docker, logging, sqlite, permissions | daemon.json log limits only for new containers; distroless "out of memory"
dk-8 | docker-ci.md | networking, nat, docker, proxmox | Container calling host's public IP hangs (no hairpin NAT)
lx-1 | linux-serwery.md | linux, debian, proxmox, cron, backups, monitoring | Debian cloud images and Proxmox ship without cron
lx-2 | linux-serwery.md | ssh, shell, bash | `ssh -n host 'cat > file' <<EOF` writes empty file
lx-3 | linux-serwery.md | backups, monitoring, bash | Backup count check after packing gives false alarms
rs-1 | rust-cargo.md | rust, cargo, build-caching, multi-agent | Shared CARGO_TARGET_DIR gives stale binaries and false test results
rs-2 | rust-cargo.md | rust, cargo, prettier, git, multi-agent | Repo-wide `cargo fmt` / `prettier .` causes merge conflicts
rs-3 | rust-cargo.md | rust, cargo, multi-agent, testing | Heavy test suites in parallel choke the machine
sb-1 | supabase.md | supabase, postgres, local-dev, permissions | CLI 2.112–2.115 creates local DB without table GRANTs
sb-2 | supabase.md | testing, vitest, supabase, ci | DB test suite green while every DB test skipped
sb-3 | supabase.md | postgrest, postgres, migrations, deployment | PostgREST stale schema cache after manual DDL
sb-4 | supabase.md | postgres, security, backup-restore | Restore from Supabase Cloud drops REVOKEs on SECURITY DEFINER functions
sb-5 | supabase.md | supabase, self-hosting, cors, caddy | Self-hosted: CORS must be handled at the gateway
sb-6 | supabase.md | supabase, self-hosting, docker, migrations | supabase/postgres image: roles without passwords, objects owned by supabase_admin
sb-7 | supabase.md | supabase, storage, backup-restore | Storage file mode: hand-copied files served as application/octet-stream
sb-8 | supabase.md | supabase, health-checks, backup-restore | Gateway /health says ok before backend is up
sb-9 | supabase.md | supabase, backup-restore, ipv6 | Dumping Supabase Cloud: IPv6-only DB host, storage list is one level deep
sb-10 | supabase.md | supabase, windows, local-dev, nextjs | Windows reserves port ranges used by `supabase start`
sb-11 | supabase.md | supabase, postgrest, testing, vitest | Test cleanup with hundreds of ids in one `.in()` fails silently
vd-1 | wideo.md | davinci-resolve, video, python, scripting | Resolve scripting API traps
win-1 | windows.md | windows, git-bash, ssh, shell | Git Bash rewrites Unix-looking arguments
win-2 | windows.md | windows, wsl, docker, supabase | Docker in WSL2: distro sleeps, stack restarts
win-3 | windows.md | windows, git, line-endings, deployment, go | `git archive` with autocrlf emits CRLF
win-4 | windows.md | windows, line-endings, python, claude-code | Agent edits and Python rewrite files with CRLF
win-5 | windows.md | windows, ssh, tailscale | Git Bash ssh ignores Windows OpenSSH agent; hung Tailscale looks like outage
win-6 | windows.md | windows, registry, startup, powershell | Startup app does not launch: StartupApproved value starts with 01
win-7 | windows.md | windows, nextjs, turbopack, worktrees, junctions | Next.js 16 `next dev` in a git worktree: `Could not find the Next.js package`
bl-1 | blender.md | blender, bpy, bvh, mesh, python | `BVHTree.overlap` finds real triangle intersections; face tags survive triangulate and join
