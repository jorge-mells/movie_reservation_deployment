# Movie Reservation Deployment

Infrastructure, deployment and operations for [movie_reservation_again](https://github.com/jorge-mells/movie_reservation_again), a FastAPI + MySQL movie reservation API. It runs on Hetzner Cloud and is provisioned with Terraform, configured with Ansible and run with Docker Compose on rootless Podman.

This is a personal project for learning DevOps by running a real service end to end: provisioning, deployment, monitoring, backups, and recovering when things break.

> **Status:** the deployment pipeline is under active development. Expect changes, and see the [issue tracker](https://github.com/jorge-mells/movie_reservation_deployment/issues) for what is still open.

## Highlights

- **Infrastructure as code:** Terraform creates the servers, private network, firewall and backup bucket. Ansible configures everything on the servers, from OS hardening to the running application.
- **Continuous deployment with automatic rollback:** pushes to the app repository deploy through GitHub Actions. Each deploy takes a backup first, waits for health checks, and rolls back both the image and the database schema if the new version fails to start.
- **Tested backups:** nightly encrypted [restic](https://restic.net/) backups go to off-site object storage, with retention and weekly integrity checks. The restore has been rehearsed in a [disaster recovery drill](docs/incidents/2026-12-19-dr-drill.md): the server was deleted, and the service was recovered with verified data in about 1.5 hours.
- **Observability and alerting:** OpenTelemetry traces, metrics and logs, plus host and container metrics, in Grafana dashboards. Alerts go to Discord.
- **Security hardening:**
  - rootless containers;
  - digest-pinned images;
  - network segmentation between proxy, app and database;
  - Fail2ban, firewalld and automatic security updates;
  - TLS from Let's Encrypt;
  - a CI deploy key restricted to a single command;
  - secrets pulled from a password manager at deploy time, never committed.
- **Written-down operations:** a [runbook](docs/runbooks/disaster-recovery.md), incident write-ups and design decisions live in [`docs/`](docs/).

## Architecture

```mermaid
flowchart LR
    users((Users)) -->|HTTPS| app
    operator[Operator] -->|Terraform + Ansible| hetzner

    subgraph hetzner["Hetzner Cloud"]
        app["Application server<br/>nginx · API · MySQL"]
        mon["Monitoring server<br/>Grafana LGTM stack"]
        bucket[("Object Storage<br/>encrypted backups")]
    end

    ci["GitHub Actions<br/>(app repository)"] -->|deploy over SSH,<br/>auto-rollback| app
    app -->|telemetry over private network| mon
    app -->|nightly backup| bucket
    mon -->|alerts| discord[Discord]
```

Two servers share a private network: one runs the application, the other the monitoring stack, so monitoring keeps working when the application server fails. [docs/architecture.md](docs/architecture.md) covers the networks, containers and ports in detail.

## Tech stack

| Area | Tools |
|---|---|
| Cloud | Hetzner Cloud (servers, private network, firewall, Object Storage); libvirt/KVM for local VMs |
| Provisioning | Terraform, cloud-init |
| Configuration | Ansible |
| Runtime | Docker Compose on rootless Podman, CentOS Stream 10 |
| Edge | nginx-proxy, acme-companion (Let's Encrypt) |
| Data | MySQL |
| Backups | restic, resticprofile |
| Observability | OpenTelemetry, Grafana `otel-lgtm` (Prometheus, Loki, Tempo), node_exporter, podman-exporter |
| Alerting | Grafana Alerting → Discord |
| Testing | k6 |
| Secrets | pass, Bitwarden CLI |

## Getting started

### Prerequisites

- Terraform 1.17, ansible-core 2.22 or newer, k6, `jq`, and a Hetzner Cloud account.
- **`pass`** with these entries under `ansible/`: `admin-password`, `db-root-password`, `db-password`, `backup-db-password`, `restic-password`, `node-exporter-password`, `grafana-password`.
- **Bitwarden CLI** (`bw`), unlocked, with these items:
  - `hcloud_token`, for the Hetzner API and DNS;
  - `s3_keys`, for the backup bucket.
- **GitHub CLI** (`gh`), authenticated. It's used to configure CD on the app repository.
- `ansible/inventory/group_vars/all/secret.yml` with the remaining secrets, such as the Discord webhook. **Never commit this file.**

### Commands

Everything runs through `deploy.sh`:

| Command | What it does |
|---|---|
| `./deploy.sh provision` | Creates the infrastructure with Terraform. |
| `./deploy.sh configure` | Configures the servers and deploys the application with Ansible. |
| `./deploy.sh restore` | Like `configure`, but first restores the database from the latest backup. |
| `./deploy.sh cleanup` | Removes DNS and CD configuration and destroys the infrastructure. |
| `./deploy.sh smoke_test <user> <password>` | Walks the main user flow against the live API. |
| `./deploy.sh stress_test <user> <password>` | Stepped load test that stops itself once the API is past its limit. |
| `./deploy.sh restore_test <user> <password> seed\|verify` | Seeds test data before a backup, or checks it after a restore. |

> **During a recovery, use `restore`, never `configure`.** `configure` skips the restore and can overwrite backups with an empty database. See the [runbook](docs/runbooks/disaster-recovery.md).

Terraform state is local, so run these commands from the same machine every time.

To deploy your own copy, start with these files:
- `terraform/main.tf`: chooses Hetzner or libvirt.
- `terraform/hetzner/variables.tf`: server size, image, network and domain.
- `ansible/inventory/group_vars/terraform.yml`: what each server runs.
- `ansible/site.yml`: role wiring and secrets.

[docs/deployment.md](docs/deployment.md) covers the details.

## Repository layout

```
.
├── deploy.sh        # entry point for every operation
├── terraform/       # hetzner/ and libvirt/ modules, selected in main.tf
├── ansible/         # site.yml and roles: security, backup, run, observability, podman-exporter, common
├── compose/         # apps/ (one Compose project per server), shared/ (proxy, database), scripts/
├── tests/           # k6 smoke, stress and restore tests
└── docs/            # architecture, runbooks, incidents, decisions
```

## Documentation

Start at [docs/README.md](docs/README.md). The most useful pages:

- [Architecture](docs/architecture.md)
- [Disaster recovery runbook](docs/runbooks/disaster-recovery.md)
- [Drill write-up, 2026-12-19](docs/incidents/2026-12-19-dr-drill.md)
- [Design decisions](docs/decisions.md)
- [Open issues](https://github.com/jorge-mells/movie_reservation_deployment/issues)

## Limitations

Known limitations and planned work are tracked as GitHub issues, for the [deployment](https://github.com/jorge-mells/movie_reservation_deployment/issues) and for the [application](https://github.com/jorge-mells/movie_reservation_again/issues).

---

<sub>This README was drafted with AI assistance (Claude).</sub>
