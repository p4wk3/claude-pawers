# Rust / cargo

## rs-1 — Shared CARGO_TARGET_DIR gives stale binaries and false test results
Symptom: `no field X`, wrong test count, `Fresh` in log, screenshot from someone else's exe.
Cause: cargo fingerprint thinks crate is fresh when another worktree built it; parallel builds overwrite artifacts.
Fix: `touch` changed crates' lib.rs (or changed .rs) in the same command before `cargo test` and check new tests are listed; separate `target/agent-<name>` for parallel builders; final tests sequentially; copy release exe out before building an older commit.
Tags: rust, cargo, build-caching, multi-agent · verified: 2026-11

## rs-2 — Repo-wide `cargo fmt` / `prettier .` causes merge conflicts
Symptom: ~20 unrelated files changed, conflicts with parallel branches.
Fix: format only touched files (`rustfmt --edition 2024 <file>`, `prettier --write <files>`).
Tags: rust, cargo, prettier, git, multi-agent · verified: 2026-11

## rs-3 — Heavy test suites in parallel choke the machine
Symptom: several agents running `cargo test` at once make everything time out.
Fix: one heavy test run at a time; on re-review test only changed packages.
Tags: rust, cargo, multi-agent, testing · verified: 2026-11
