# Backups and restore

## Overview

<!--
- What is backed up, how often, where to, and how long it's kept.
- Diagram: mysqldump → restic → object storage bucket, and the restore path back.
-->

## Storage

<!--
- Bucket setup in terraform/hetzner/resources.tf: why versioning, why the lifecycle rules?
- What happens if someone deletes a backup object by mistake?
- restic encrypts the repo: where does the restic password live, and what if you lose it?
-->

## How a backup runs

<!--
- Walk through profiles.yaml.j2: schedule, the run-before step, stdin-command.
- Why dump through a separate db_backup container instead of exec into db?
- Why a dedicated `backup` MySQL user, and why exactly those grants?
- Why tag each snapshot with the app image?
- When else does a backup run? (end of configure, pre-deploy in redeploy.sh)
-->

## Retention and integrity checks

<!--
- The keep-* policy in plain words: how far back can you restore?
- What does the weekly `check` catch?
-->

## Restore

<!--
- Walk through restore-db.sh step by step.
- Why must the app image match the snapshot?
- Why does setup-db.sh run before the dump is loaded?
- How do you know a restore worked? (link the runbook's Verify step)
-->

## Monitoring

<!--
- How backup status reaches Grafana (resticprofile .prom file → node_exporter textfile collector).
- The two alerts and what each catches. Link observability.md.
-->

## Limitations

<!-- Link the relevant rows in known-issues.md rather than repeating them. -->
