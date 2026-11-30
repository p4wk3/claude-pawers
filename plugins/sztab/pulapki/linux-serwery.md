# Linux servers, SSH, backups, Proxmox

## lx-1 — Debian cloud images and Proxmox ship without cron
Symptom: /etc/cron.d jobs never run; "ran by hand" worked.
Cause: `cron` not installed; Proxmox vzdump uses pvescheduler and masks it.
Fix: install/enable `cron` (also in VM template); never accept a manual run as schedule proof; independent heartbeat that notifies.
Tags: linux, debian, proxmox, cron, backups, monitoring · verified: 2026-09

## lx-2 — `ssh -n host 'cat > file' <<EOF` writes empty file
Cause: `-n` replaces stdin with /dev/null.
Fix: write locally and scp, or drop `-n`.
Tags: ssh, shell, bash · verified: 2026-10

## lx-3 — Backup count check after packing gives false alarms
Symptom: DB count 144 vs archive 143, job pages though data is complete.
Cause: file uploaded mid-run.
Fix: count before packing, require archive >= db (alarm if much larger); validate counts are numeric.
Tags: backups, monitoring, bash · verified: 2026-11
