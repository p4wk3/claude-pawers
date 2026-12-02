# Claude Code, subagents, browser automation, MCP tools

## ag-1 — Worktree subagents start from session start commit or main
Symptom: stale code in agent branch, PR conflicts; Edit refused on another session's worktree; `git worktree remove` fails on long node_modules paths.
Fix: first brief step `git fetch && git checkout -B <branch> <full-base-sha>`, check `git log -1`; cleanup `rm -rf .claude/worktrees/agent-* && git worktree prune`.
Tags: claude-code, subagents, git, worktrees · verified: 2026-11

## ag-2 — Background tab throttles timers in browser tests
Symptom: `setInterval` fires ~1.4/s; `Page.captureScreenshot timed out`; UI stale while fetch shows real state.
Cause: Chrome throttles when `visibilityState` is hidden.
Fix: check `document.visibilityState` first, bring window to front; don't test while dev watchers restart API; prefer headless Playwright.
Tags: browser-automation, chrome, playwright, testing · verified: 2026-11

## ag-3 — Claude in Chrome loses typed text and clicks on local dev apps
Symptom: empty fields after `type`, ref clicks do nothing, tab group vanishes, false bug reports.
Fix: `form_input` + verify `input.value` via JS; click by coordinates from fresh screenshot; check server log and network before reporting a bug; for local tests playwright-core with isMobile/hasTouch.
Tags: claude-in-chrome, playwright, browser-automation, testing · verified: 2026-11

## ag-4 — DesignSync get_file truncates at ~192 KB silently
Symptom: binaries (e.g. WebP 250–900 KB) corrupt, only `"truncated": true`.
Fix: check `truncated`; fetch binaries locally, not through it.
Tags: mcp, designsync, claude-code · verified: 2026-11

## ag-5 — Subagent `isolation: "worktree"` is a worktree of the session's repo, not of another repo
Symptom: agent working on a different repository reports `BLOCKED`: its worktree has no such plugin/files; its own `git worktree add` against the other repo is refused.
Fix: create the worktree yourself (`git -C <other repo> worktree add -b <branch> <path> main`), start the agent WITHOUT `isolation` and give it the absolute path in the brief ("work only there, do not create worktrees"); remove worktree and merged branch afterwards.
Tags: claude-code, subagents, git, worktrees · verified: 2026-11

## ag-6 — `prettier` CLI silently skips paths containing `(app)` or `[id]`
Symptom: `prettier --check "src/app/(app)/x.tsx"` prints "No files matching the pattern" and exits without checking anything.
Cause: parentheses and brackets are parsed as glob syntax.
Fix: use the Node API (`prettier.check(source, {filepath})`) or run it through lint-staged; an empty run is not proof the file is formatted.
Tags: prettier, nextjs, formatting · verified: 2026-12
