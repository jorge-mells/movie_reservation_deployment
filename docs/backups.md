# Backups and restore

## Overview

Only the application database is backed up. Each backup is a SQL dump, tagged with the application image that was running when it was taken, so that a restore can bring back the matching version of the app.

Backups run daily at 03:00 (server time), and before every deployment. restic compresses and encrypts each dump on the server, then uploads it to a bucket in Hetzner Object Storage (S3-compatible). Old backups are removed according to a retention policy, and the repository is checked for integrity every week (see [Retention and integrity checks](#retention-and-integrity-checks)).

## Storage

Backups are stored in the Object Storage bucket described above, under the `prod-db/` prefix. The bucket is set up to make backups hard to lose by accident:

- **Versioning:** when an object is deleted or overwritten, the bucket keeps the previous version instead of discarding it. A mistaken delete, whether from a command run by hand or from a `restic prune`, can therefore be undone.
- **Lifecycle rules:** previous versions are permanently deleted 30 days after they stop being current, so recovery is possible within that window without storage growing forever. Uploads that were interrupted halfway are cleaned up after 7 days.

These settings protect against mistakes, not against an attacker: anyone holding the bucket's keys can also delete the old versions (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).

Everything restic stores is encrypted. The encryption key is kept in the repository itself, protected by the restic password. The password is stored in `pass` on the operator's machine (`ansible/restic-password`), and Ansible writes it to the backup server so that scheduled backups can run unattended. **Without the password, the backups cannot be decrypted.**

## How a backup runs

Backups are run by resticprofile, which triggers them on the schedule described in [Retention and integrity checks](#retention-and-integrity-checks). Each run goes through these steps:

1. **Record the app image.** A `run-before` hook in `profiles.yaml` reads the configured app image from `.env.prod` and tags the snapshot with it. The database schema depends on the migrations of the app version that created it, so a restore needs to bring back that same version. The restore script uses this tag to do so.
2. **Dump the database.** resticprofile starts a short-lived `db_backup` container that runs `mysqldump` and streams the output straight into restic, without writing it to disk. The dump runs in its own container, separate from the database, so a failed or memory-hungry backup cannot take down the database container.
3. **Use a read-only user.** The dump connects as a dedicated `backup` user that can read the application database but not modify it. A compromised backup job can therefore expose data but not change or delete it, and a faulty backup procedure cannot corrupt the database.
4. **Report the result.** After each run, resticprofile writes the backup's status as metrics that Grafana collects. Alerts fire when a backup fails or when no backup has succeeded for over 26 hours (see [Monitoring](#monitoring)).

## Retention and integrity checks

Old backups are thinned out by a retention policy that keeps the newest snapshot of each of the last 14 days, 8 weeks and 4 months. Together, these allow restoring the database to any of the last two weeks, to one point per week for about two months, and to one point per month for about three months.

The extra weekly and monthly snapshots cover problems that go unnoticed for a while. If data is silently corrupted or deleted, every backup taken afterwards contains the damage, so the policy keeps restore points from well before it. Older points are spaced further apart because, for a problem discovered weeks later, losing a few extra days of data matters less than being able to go back at all.

Every Sunday at 04:00 (server time), restic checks the repository's integrity. It verifies that every file the retained snapshots need exists in the bucket and that restic's index is consistent. It does not download the backed-up data, so it cannot detect whether that data has been corrupted in storage, or whether a backup can actually be restored. Only a restore test shows that.

## Restore

A restore is started with `./deploy.sh restore`, which runs the normal Ansible playbook with restore enabled. Before the application starts, Ansible runs `~/bin/restore-db.sh` on the application server, which:

1. **Selects the newest snapshot** tagged `prod-db`.
2. **Pins the matching app image.** It reads the image tag recorded with that snapshot and writes it to `IMAGE=` in `.env.prod`, so the app version that starts afterwards matches the restored schema. If the snapshot has no image tag, the restore stops.
3. **Starts the database** and waits until it reports healthy.
4. **Prepares the database** by running `setup-db.sh`, which creates the application database, the application user and the backup user, with the passwords from `.env.prod`. On a new server, the dump has nowhere to go without this step.
5. **Loads the dump.** It streams `prod.sql` from the snapshot straight into MySQL, without writing it to disk.

Ansible then starts the rest of the stack with the pinned image. A successful run only means the script did not fail; see the [runbook](runbooks/disaster-recovery.md#step-3-verify) for how to verify the restored data.

## Monitoring

After each run, resticprofile writes the backup's result as Prometheus metrics to a `.prom` file in node_exporter's textfile directory. node_exporter reads that directory every time it is scraped and includes the metrics alongside its own, so the collector on the monitoring server picks them up with the regular host metrics. A backup only runs for a short time once a day, so nothing could scrape it directly. The textfile collector keeps its last result available until the next run.

Grafana evaluates two alert rules on these metrics and notifies Discord:

| Alert | Fires when | Catches |
|---|---|---|
| **prod-db backup failed** | The last run reported failure or a warning (`resticprofile_backup_status` below 2) | Backups that ran but did not succeed |
| **prod-db backup is stale** | No backup has run for over 26 hours (`resticprofile_backup_time_seconds`) | Backups that stopped running, for example a stopped schedule |

If the metrics are missing entirely, for example because the server or node_exporter is down, both rules report *No Data* rather than a failed backup. See [observability](observability.md) for how metrics reach Grafana and how alerting is set up.

<!-- ## Limitations -->

<!-- Link the relevant GitHub issues rather than repeating them. -->
