# Movie Reservation Deployment

Infrastructure, configuration and deployment for [movie_reservation_again](https://github.com/jorge-mells/movie_reservation_again), a FastAPI + MySQL movie reservation API.

One command provisions the servers (Terraform), a second hardens them and deploys the app (Ansible + rootless Podman Compose). The result is two hosts: one runs the application, the other runs a full observability stack that collects metrics, logs and traces from the first.

- **Provisioning:** Terraform for Hetzner Cloud, or local libvirt/KVM VMs
- **Configuration:** Ansible roles for hardening, container runtime, DNS, CD and monitoring
- **Runtime:** rootless Podman with Docker Compose, Nginx reverse proxy and automatic Let's Encrypt TLS
- **Observability:** OpenTelemetry + Grafana LGTM (Loki, Grafana, Tempo, Mimir/Prometheus), node and Podman exporters, provisioned dashboards
- **Reliability:** health-gated deploys with automatic image and database rollback, service verification, restart-on-reboot
- **Testing:** k6 smoke and stress tests against the live API

## Architecture

```
                          Internet
                             │  80/443
             ┌───────────────┴────────────────┐
             ▼                                ▼
┌─────────────────────────────┐   ┌─────────────────────────────┐
│ app host (server 0)         │   │ monitoring host (server 1)  │
│ api.<domain>, www.<domain>  │   │ monitoring.<domain>         │
│                             │   │                             │
│  nginx-proxy + acme         │   │  nginx-proxy + acme         │
│  movie_reservation (API)    │   │  otel-lgtm                  │
│  MySQL                      │   │   ├─ OTel Collector :4318   │
│                             │   │   ├─ Prometheus/Mimir       │
│  node_exporter   :9100 (TLS)│◄──┼───┤  (scrapes exporters)    │
│  podman_exporter :9882      │   │   ├─ Loki, Tempo            │
│                             │   │   └─ Grafana :3000          │
│  app ── OTLP (metrics,      │───┼──►                          │
│          logs, traces)      │   │                             │
└─────────────────────────────┘   └─────────────────────────────┘
          private network: telemetry and scraping stay off the public internet
```

Each host gets its own Compose app from `compose/apps/`, its own subdomains and its own `.env.prod`, all driven by the per-server config in `ansible/inventory/group_vars/terraform.yml`.

## Repository layout

```
.
├── deploy.sh                  # entry point: provision / configure / test / cleanup
├── terraform/                 # infrastructure (Hetzner or libvirt, picked in main.tf)
├── ansible/
│   ├── site.yml               # main playbook
│   ├── cleanup.yml            # DNS and CD teardown
│   ├── inventory/group_vars/terraform.yml   # per-server config
│   └── roles/
│       ├── security/          # updates, fail2ban, firewalld
│       ├── run/               # podman, compose deploy, DNS, CD
│       ├── observability/     # Grafana dashboards
│       ├── podman-exporter/   # container metrics
│       └── common/            # shared restart-and-verify helper
├── compose/
│   ├── apps/
│   │   ├── movie-reservation.yaml   # API + MySQL + proxy
│   │   ├── monitoring.yaml          # otel-lgtm + proxy
│   │   └── config/                  # collector and dashboard provisioning config
│   ├── shared/                # reusable proxy and db service definitions
│   └── scripts/setup-db.sh    # creates the app database and user
└── tests/
    ├── smoke-test.js          # k6 functional check of the main user flow
    └── stress-test.js         # k6 stepped load test
```

## Infrastructure (Terraform)

The active module is selected in `terraform/main.tf`. Hetzner is the default.

**Hetzner Cloud (`terraform/hetzner/`)**

Creates:
- Private network and subnet, used for telemetry and metric scraping between hosts.
- Firewall with SSH, HTTP, HTTPS and ICMP ingress rules.
- SSH key registration.
- Virtual machines with cloud-init configuration (hostname, Ansible user, authorized key), each attached to the private network with a fixed IP.
- Ansible inventory resources for the provisioned machines (public IP, private IP, domain).

Terraform waits for cloud-init to finish on each VM before it hands the hosts over to Ansible.

**Libvirt (`terraform/libvirt/`)**

Creates:
- NAT-enabled virtual network with DHCP reservations.
- Cloud-init disks.
- VM root disks.
- KVM virtual machines.
- Ansible inventory configuration.

Libvirt lets you test the whole setup on local VMs.

## Configuration (Ansible)

`ansible/site.yml` runs against every host Terraform created. It first merges each server's static `run_env` with generated and secret values (the `dynamic_env` list chooses which ones) to build that host's `.env.prod`. Then it applies these roles:

| Role | What it does |
|---|---|
| `security` | System updates, automatic security updates, Fail2ban, firewalld with SSH/HTTP/HTTPS |
| `run` | Installs Podman + the Compose plugin, enables the rootless Podman socket, deploys the Compose app, manages DNS records and sets up GitHub CD |
| `prometheus.prometheus.node_exporter` | Host metrics on the private IP, with TLS and basic auth |
| `podman-exporter` | Per-container metrics as a user service |
| `observability` | Downloads and installs the Grafana dashboards (monitoring host only) |

Optional features are turned on per server with flags like `enable_node_exporter`, `setup_observability` and `run_setup_cd`.

### Security (`security` role)

Applied to every host before anything else is deployed:

- **System updates:** upgrades all packages to the latest version (controlled by `security_upgrade_to_latest`).
- **Automatic security updates:** installs `dnf-automatic`, configured to download and apply security updates only, with its timer enabled.
- **Fail2ban:** protects SSH with a jail that bans an IP for 1 day after 5 failed attempts in 10 minutes. On CentOS it is installed from EPEL, which stays disabled by default.
- **Firewalld:** enabled with SSH, HTTP and HTTPS allowed. Other ports are opened only where needed: `4318` for the OTel collector on the monitoring host, and `9100`/`9882` for the exporters.

Each of these services is started through the `restart-and-verify-service` helper, so the play fails if one doesn't come up (see [Reliability](#reliability)).

Security also comes from other parts of the setup:
- The Hetzner cloud firewall in front of the hosts.
- Rootless Podman, so containers don't run as root on the host.
- The CI deploy key can only run the deploy script (see [Health-gated deploys](#health-gated-deploys-with-automatic-rollback)).
- node_exporter uses TLS and basic auth, and the exporter and collector ports listen on private IPs only.
- Secrets come from `pass` / Bitwarden at deploy time and are never committed.

## Observability

All telemetry goes to the monitoring host over the private network. Grafana is available at `https://monitoring.<domain>`.

### Signals

| Signal | Source | Path |
|---|---|---|
| **Traces** | FastAPI app, OpenTelemetry auto-instrumentation | OTLP/HTTP → collector → Tempo |
| **Logs** | Python logging, OTel log auto-instrumentation | OTLP/HTTP → collector → Loki |
| **App metrics** | HTTP server metrics (stable semconv names) | OTLP/HTTP → collector → Prometheus |
| **Host metrics** | `node_exporter` on each host (`:9100`, TLS + basic auth) | scraped every 15s |
| **Container metrics** | `prometheus-podman-exporter` (`:9882`) | scraped every 15s |

The app is configured entirely through standard `OTEL_*` environment variables that Ansible generates. The collector endpoint is filled in from the monitoring host's private IP, and the service name comes from the Compose app name. `OTEL_SEMCONV_STABILITY_OPT_IN=http` makes the app emit the stable HTTP metric names that the dashboards query.

The collector runs inside `grafana/otel-lgtm`. `compose/apps/config/otel-collector-config.yaml` extends its default config with Prometheus scrape jobs for the exporters.

### Dashboards

Dashboards are provisioned automatically into an **Infrastructure** folder in Grafana:

| Dashboard | Source | Shows |
|---|---|---|
| **RED Metrics FastAPI** | `ansible/roles/observability/files/dashboards/` | Request rate, error rate, duration histogram, heatmap and percentiles |
| **Node Exporter Full** | grafana.com #1860 | CPU, memory, disk, network per host |
| **Podman Exporter** | grafana.com #21559 | Per-container resource usage and state |

Community dashboards are downloaded at a pinned revision, and their datasource placeholder is rewritten to the bundled Prometheus. To add one, append it to `observability_grafana_dashboards` in `ansible/roles/observability/defaults/main.yml`, or drop a JSON file into the role's `files/dashboards/`.

## Reliability

### Health-gated deploys with automatic rollback

Continuous deployment is driven from the application repo's GitHub Actions. Ansible sets up everything that pipeline needs:

1. Generates an ed25519 deploy key and stores it as a GitHub secret (once).
2. Publishes the target hosts (user, IP, FQDNs) to a `DEPLOY_HOSTS` repository variable.
3. Installs the deploy script and adds the public key to `authorized_keys` with a **forced command**, `no-pty`, and no agent or port forwarding. The CI key can only run the deploy script.

The deploy script (`ansible/roles/run/templates/redeploy.sh.j2`) accepts `deploy <image>` and `rollback`:

- **Pre-flight:** refuses to deploy if any expected service isn't already running.
- **Snapshot:** records the current image and the current Alembic schema revision.
- **Deploy:** switches the image and runs `compose up --wait`, which blocks until every container reports healthy (120s timeout).
- **Automatic rollback:** if the new version doesn't become healthy, it runs `alembic downgrade` to the recorded revision using the *new* image (the only one that knows how to undo its own migrations), then restores the previous image and waits for it to come up healthy again.

### Health checks and startup ordering

- The API has an HTTP healthcheck on `/health`, and MySQL has a `SELECT 1` healthcheck.
- The API only starts after the database reports healthy. A `pre_start` hook runs `setup-db.sh` to create the database and user idempotently.
- Ansible's Compose deploy also waits for all services to become healthy before the play continues.

### Surviving logout and reboot

Rootless Podman services are scoped to the user session. Without extra setup, containers stop when the deploy user's last session ends. This caused a real outage of both the app and the monitoring stack. To prevent it:

- `loginctl enable-linger` keeps the user's services running without an active session.
- `podman-restart.service` brings back containers that have a restart policy after a reboot.
- The proxy, ACME companion and database use `restart` policies.

### Verified service restarts

The `common` role provides `restart-and-verify-service`, which every systemd-managed component uses (Podman socket, node_exporter, podman-exporter). It restarts the unit, polls until it is actually `active`, and if it isn't, fails the play with the last 50 lines of the unit's journal. A broken service stops the play with a clear error instead of failing silently.

### Reproducible images and config

- Container images for the proxy and database are pinned by digest.
- Each host's `.env.prod` is written with mode `0600`.

## Testing

Both tests use [k6](https://k6.io/), create their own data through the admin API, and clean it up again in `teardown()`. They work against an empty deployment.

**Smoke test (`tests/smoke-test.js`)** walks the full user flow: health, browse movies, showtimes and seats, register, log in, reserve a seat, list and cancel the reservation, refresh the token, log out. The thresholds are strict: every check must pass, no request may fail, and p95 must stay under 500 ms. Run it after a deploy.

**Stress test (`tests/stress-test.js`)** seeds a small cinema (5 theaters × 100 seats, 50 movies, 250 showtimes), then sends anonymous browsing traffic with a ramping arrival rate. It starts at 15 req/s and adds 15 req/s every minute, up to 210 req/s. It aborts automatically once p95 goes over 1 s or the error rate goes over 5%, so the stage it reached is roughly the API's capacity. The k6 web dashboard runs live at `http://localhost:5665`, and you can watch the RED dashboard in Grafana at the same time.

## Deployment

### Prerequisites

- Terraform, Ansible, k6
- `pass` with the entries under `ansible/` (`admin-password`, `db-root-password`, `db-password`, `node-exporter-password`, `grafana-password`)
- Bitwarden CLI (`bw`) with a `hcloud_token` item, used for Hetzner DNS
- GitHub CLI (`gh`), authenticated, used to configure CD on the app repo
- Secret inventory values in `ansible/inventory/group_vars/all/secret.yml`. **Never commit this file.**

### Commands

```sh
./deploy.sh provision                          # terraform init/plan/apply
./deploy.sh configure                          # install galaxy deps, run site.yml
./deploy.sh smoke_test  <admin-user> <admin-password>
./deploy.sh stress_test <admin-user> <admin-password>
./deploy.sh cleanup                            # remove DNS/CD config, terraform destroy
```

Terraform state is local, so always run these from the same machine (or add a remote backend).

### Customising

| File | Purpose |
|---|---|
| `terraform/main.tf` | Choose Hetzner or libvirt |
| `terraform/{hetzner,libvirt}/variables.tf` | Server sizes, images, network, domain |
| `ansible/inventory/group_vars/terraform.yml` | Per-server role: which Compose app, subdomains, env, feature flags |
| `ansible/site.yml` | Role wiring and the generated/secret env values |
| `ansible/roles/*/defaults/main.yml` | Role defaults |
| `compose/apps/*.yaml` | Service definitions per host |

## Limitations and future work

- **Alerting:** metrics, logs and traces are collected, but no alert rules or notification channels are set up yet.
- **Backups:** no automated MySQL backup or restore.
- **Infrastructure testing:** Terraform and Ansible have no automated tests (e.g. Molecule, `terraform validate` in CI).
- **Single points of failure:** one app host, one database, no replication.
- **Exporter security:** the Podman exporter has no TLS or auth (it is only reachable on the private network). The node_exporter basic-auth username is hardcoded.
- **Config reloads:** changes to mounted config files (e.g. the collector config) need a manual container restart.
- **Hardcoded values:** the app service name in the deploy script and the default base URL in the k6 tests.
