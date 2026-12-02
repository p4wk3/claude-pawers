# Windows (Git Bash, WSL, line endings, system)

## win-1 — Git Bash rewrites Unix-looking arguments
Symptom: `bash: line 1: C:/Program: No such file` from `ssh host '/srv/x'`; `/m` becomes `M:/`; routes like `/visits` become paths.
Cause: MSYS path conversion.
Fix: prefix `MSYS_NO_PATHCONV=1` or run from PowerShell.
Tags: windows, git-bash, ssh, shell · verified: 2026-11

## win-2 — Docker in WSL2: distro sleeps, stack restarts
Symptom: containers 3–5 s uptime, auth in Restarting, gateway 503, data "vanishes".
Cause: idle WSL distro shuts down; 127.0.0.1 forwarding drops on restart.
Fix: keep alive `wsl -d <distro> -- bash -lc "sleep 2400"` in background; put SQL/scripts in files, pass /mnt/c paths, psql via `docker exec`.
Tags: windows, wsl, docker, supabase · verified: 2026-11

## win-3 — `git archive` with autocrlf emits CRLF
Symptom: scripts on server fail `cannot execute: required file not found`; `gofmt -l` flags every file.
Fix: `git -c core.autocrlf=false archive …` or `sed -i 's/\r$//'` before scp.
Tags: windows, git, line-endings, deployment, go · verified: 2026-10

## win-4 — Agent edits and Python rewrite files with CRLF
Symptom: `git diff --stat` shows thousands of changed lines after a small edit.
Cause: Windows text mode writes CRLF.
Fix: compare with `git diff --ignore-space-at-eol --stat`, fix with `sed -i 's/\r$//'`; in Python `open(p,'w',encoding='utf-8',newline='')`; never normalize whole repo.
Tags: windows, line-endings, python, claude-code · verified: 2026-11

## win-5 — Git Bash ssh ignores Windows OpenSSH agent; hung Tailscale looks like outage
Symptom: `Permission denied (publickey)` with a valid loaded key; hours of SSH timeouts.
Cause: bundled ssh does not talk to Windows agent; Tailscale stuck at "starting".
Fix: put `C:\Windows\System32\OpenSSH` first in PATH (`core.sshCommand` too), check `ssh-add -l`; run `tailscale status` before blaming servers.
Tags: windows, ssh, tailscale · verified: 2026-10

## win-6 — Startup app does not launch: StartupApproved value starts with 01
Symptom: entry exists in HKCU\…\Run but never starts.
Cause: Task Manager disabled it (`01…` in Explorer\StartupApproved\Run); only `02…` starts.
Fix: set `02 00…` or re-enable in Task Manager; verify event 9707 in Shell-Core/Operational.
Tags: windows, registry, startup, powershell · verified: 2026-11

## win-7 — Next.js 16 `next dev` in a git worktree: `Could not find the Next.js package`
Symptom: Turbopack cannot resolve `next` when the worktree's `node_modules` are junctions to the main checkout.
Cause: Turbopack refuses paths outside its root and requires `turbopack.root` and `outputFileTracingRoot` to be equal.
Fix: run the app from a scratch copy with both set to a common parent of worktree and checkout (or install dependencies inside the worktree); vitest is not affected.
Tags: windows, nextjs, turbopack, worktrees, junctions · verified: 2026-12
