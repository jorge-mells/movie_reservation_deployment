# Known issues

<!--
One entry per issue: what happens, impact, workaround, and the fix you'd like.
Move resolved ones out (or mark them resolved with the date and the fix).

Candidates:
- The runbook's Known gaps table (move it here, or keep it there and link it)
- Restore picks every snapshot tag except prod-db as the image: a pre-deploy snapshot
  has an extra tag, which likely breaks it. Also redeploy.sh sets the new image *before*
  the pre-deploy backup, so that snapshot is tagged with the wrong image.
- Grafana / otel-lgtm exposure to the internet (notes.md)
- Dashboards don't show the monitoring server itself (notes.md)
- podman-exporter scraped without TLS or auth (otel-collector-config.yaml WARN)
- dnf upgrades not pinned; unvetted updates can break things (notes.md)
- APP_SERVICE hardcoded in redeploy.sh; prod-db profile hardcoded
- metrics, logs, traces all lost upon disaster for monitoring stack
- libvirt stack doesn't fully work; ansible not configured for libvirt yet
- object_locking = false, and the servers use the same S3 keys as Terraform (from the s3_keys Bitwarden item). Anyone who compromises the app server could therefore delete every backup version, not just the current files. The usual fixes:
  - separate keys for the servers that can only write, not delete;
  - object lock, so nobody can delete backups before they expire.
- check your podman socket exposure since access to it might compromise your service
  - reverseproxy and acme-companion mount it; `:ro` doesn't make a socket read-only,
    so anything in those containers can use the full Podman API.
  - fixes: a socket proxy allowing only read calls, or nginx-proxy's separate docker-gen mode.
- Single instance, no high availability: one app server, one database, no replication.
  Losing the server means downtime until a restore (about 1.5 h in the last drill).
- Terraform state is local (/var/lib/terraform/...): only one machine can deploy, the
  state isn't backed up, and infrastructure can't be deployed from CI.
- No infrastructure tests: nothing checks the Terraform and Ansible code itself before
  it runs against real servers; only the deployed app is tested (k6). Bugs show up on
  real servers, e.g. the restore bugs found during the drill. Possible layers:
    - static checks: terraform fmt -check / validate, tflint, ansible-lint, yamllint
    - dry runs: terraform plan, ansible-playbook --check --diff
    - role tests: Molecule runs a role in a throwaway container or VM, asserts the
      result, and runs it a second time to prove idempotency (0 changed)
    - running all of this in CI on every push
-->

## crun/podman OOM issue (`oom_score_adj` workaround)

<!--
Referenced from compose/shared/db.yaml and compose/apps/movie-reservation.yaml.
- What broke, and which crun update caused it? (link: https://github.com/podman-container-tools/podman/pull/30243)
- Why does oom_score_adj: 200 work around it?
- How to check whether it can be removed.
-->
