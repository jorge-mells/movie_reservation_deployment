# Design decisions

<!--
One entry per decision. Keep each short:

## <Decision>
**Context:** what problem or constraint you had.
**Decision:** what you chose.
**Alternatives:** what else you considered and why not.
**Consequences:** what it costs you, what got harder.

Candidates from notes.md and the code (pick the ones that were real choices):
- Rootless Podman instead of Docker (notes.md has the reasoning already)
- No separate deploy user (notes.md)
- Compose on VMs instead of Kubernetes
- restic + resticprofile for backups
- Logical dumps (mysqldump) instead of volume snapshots
- Hetzner Object Storage for off-site backups
- otel-lgtm all-in-one instead of separate Prometheus/Loki/Tempo
- Discord for alerts
- pass and Bitwarden for secrets
- Restore as a separate deploy.sh command instead of automatic
-->
