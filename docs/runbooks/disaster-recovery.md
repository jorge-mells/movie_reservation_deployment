# Runbook: recovering from server or database loss

19\. Dez. 2026 · @jorge-mells

> **⚠️ NEVER RUN `./deploy.sh configure` DURING A RECOVERY.** It skips the restore and can overwrite your backups with an empty database. Use `./deploy.sh restore` only. The script does not guard against this yet (see Known gaps).

This runbook brings the movie reservation site back after the server or its database is lost. Follow the steps in order; each one says how to know it worked.

## Before you start

Check these first; each one has blocked a recovery before.

- **Secrets:** make sure Ansible can talk to your secrets provider (for example, your Bitwarden session is unlocked). Every `deploy.sh` command below needs it.
- **Tools on your machine:** the deployment repo checked out, `terraform`, `ansible`, and `k6` (for drills).
- **Access:** SSH key for the `ansible` user on the server, the Hetzner console, and the Discord server for status updates.

## Step 0: Communicate

Post before you touch anything, then keep every promised update time.

1. Post in `#incidents`: what is down, that you are working on it, and when the next update comes (for example, in 30 minutes).
2. Keep a running log in the incident channel: commands run, errors, decisions. It lets someone else take over and becomes the postmortem.
3. Post at each promised time, even if the update is “still working on it”. Say only what you have confirmed.

## Step 1: Decide whether to recreate the server

Avoid recreating the server if it is still up: rebuilding the whole infrastructure is the slowest and least-tested path.

- **Server still up** (you can SSH in): skip to Step 2.
- **Server gone or unusable:** make sure it is deleted in the Hetzner console, then run:

```bash
./deploy.sh provision
```

**Check the public IP afterwards.** If Hetzner assigned a different IP, stop: that path is untested and DNS will still point at the old address (see Known gaps).

## Step 2: Restore

Once the server is back, or you are sure it does not need recreating, restore the database and start the app:

```bash
./deploy.sh restore
```

> **⚠️ `restore`, NOT `configure`.** `configure` skips the restore and may overwrite your backups.

It worked when the Ansible task “Restore db if enabled” reports `changed` with no error. That only means the script did not fail; Step 3 confirms the data is actually there.

## Step 3: Verify

Do not take a backup or call the incident resolved until this step passes.

**In production:**

1. The API answers:

```bash
curl -sS -m 10 -w '\nHTTP %{http_code}\n' https://api.jorgemells.com/health
```

2. You can log in and list movies.
3. The newest reservation is about as recent as the last backup. The gap between them is the data lost in this incident.

**In a test environment (drill)**, also run the seeded-data check:

```bash
./deploy.sh restore_test <admin_username> <admin_password> verify
```

It passes when it reports the canary reservation present and all seeded movies present.

## Step 4: Re-establish backups

Restore does not recreate the backup metrics, so take a backup by hand once Step 3 has passed. On the server:

```bash
resticprofile -n prod-db backup
```

It worked when the output shows `finished 'backup'` and the retention step completes with no error.

**If retention fails with “repository is already locked”:** a crashed restic run left a stale lock. Check that no restic is running, then remove it:

```bash
resticprofile -n prod-db list locks
pgrep -a restic                   # must print nothing
resticprofile -n prod-db unlock
```

Then run the backup again.

## Step 5: Confirm monitoring and close the incident

The incident is over when users are served and monitoring sees the server again.

1. In Grafana, the Node Exporter dashboard for `vm0` shows data again. Use an absolute time range covering the outage, not “last 30 minutes”.
2. `#alerts` shows `[RESOLVED]` for every alert that fired during the outage.
3. Post the final update in `#incidents`: service restored, data verified, how much data was lost if any.
4. Write the postmortem from the incident log: timeline, recovery time, what broke, and follow-up tasks.

## Running a drill

A drill tests this runbook end to end; the seed must exist before the backup you restore from.

1. Seed test data. The script is idempotent: it does nothing if its seeded data is still present.

```bash
./deploy.sh restore_test <admin_username> <admin_password> seed
```

2. Take a backup on the server: `resticprofile -n prod-db backup`, and confirm the newest snapshot with `resticprofile -n prod-db snapshots`.
3. Start a timer and destroy the server (or simulate the failure you are testing).
4. Follow Steps 0–5. Step 3 includes the `verify` run.
5. Stop the timer when Step 3 passes; that is the recovery time. Add a row to Drill history.

Take screenshots as you go and save them to `docs/images/<date>-drill/` for the write-up in `docs/incidents/`: dashboards going to No data, the Discord alert firing and resolving, the provider console, the restore output, and the `verify` result.

## Known gaps

These are not handled yet; each is a task to fix and then test in a drill.

| Gap | Risk | Current workaround | Tracked in |
| --- | --- | --- | --- |
| `deploy.sh configure` is not guarded | Running it during a recovery skips the restore and can overwrite backups | The warnings in this runbook | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |
| New public IP after `provision` is untested | DNS still points at the old IP; TLS certificates may fail to issue | Stop and handle DNS by hand | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |
| Restore always uses the latest snapshot | A bad or unverified latest snapshot gets restored | Run the restore script by hand with an older snapshot (untested) | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |
| Restore passes `.env.prod` to the db container through stdin | Values with `$`, quotes or spaces, or other read-only shell variables, can break it | Filters `UID`, `EUID` and `PPID`; marked as a hack in the script | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |
| Restore does not recreate backup metrics | Backup alerts show NoData until the next backup | Manual backup in Step 4 | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |
| Alerts describe a lost server as a failed backup | Misleading first page during an outage | Read `grafana_state_reason`; NoData means the metric is missing, not a failed backup | [#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5) |

## Drill history

| Date | Scenario | Recovery time | Result and main findings |
| --- | --- | --- | --- |
| [2026-12-19](../incidents/2026-12-19-dr-drill.md) | Server deleted from the Hetzner console | About 1.5 h, including an interruption | Recovered, seeded data verified. Restore had never run on an empty server: database, app user, setup-script path and environment all had to be fixed. Same IP was reassigned, so the IP-change path stayed untested. |
