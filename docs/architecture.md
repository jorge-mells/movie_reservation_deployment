# Architecture

## Overview

The application is deployed as a classic three-tier architecture on a single server using Docker Compose (on rootless Podman): an nginx reverse proxy, the backend API and a MySQL database.

```mermaid
flowchart LR
    internet((Internet))

    subgraph app["Server 0: application"]
        proxy["nginx reverse proxy<br/>publishes :80, :443"]
        backend["movie_reservation backend<br/>listens on :8000"]
        db[("MySQL<br/>listens on :3306")]
        exporters["node_exporter :9100<br/>podman-exporter :9882<br/>(host services)"]
        proxy -- "external network" --> backend
        backend -- "database network" --> db
    end

    subgraph mon["Server 1: observability"]
        mproxy["nginx reverse proxy<br/>publishes :80, :443"]
        lgtm["otel-lgtm<br/>Grafana :3000<br/>OTLP receiver :4317, :4318"]
        mproxy -- "external network" --> lgtm
    end

    internet -- "HTTP/HTTPS" --> proxy
    internet -- "HTTP/HTTPS" --> mproxy
    backend -- "OTLP push over private network" --> lgtm
    lgtm -. "scrape over private network" .-> exporters
```

The reverse proxy is the only container that publishes ports to the host, accepting HTTP (80) and HTTPS (443) traffic from the internet. It shares the external network with the backend, which listens on port 8000. The database is attached only to a separate database network, shared with the backend, and listens on port 3306. As a result, the proxy can reach the backend but not the database, and neither the backend nor the database is reachable from outside the host.

The observability stack runs on a second server, also using Docker Compose. Grafana, from the all-in-one otel-lgtm image, is served behind its own nginx reverse proxy. The image's OpenTelemetry (OTLP) receiver ports, 4317 (gRPC) and 4318 (HTTP), are published only on the server's private network interface. This lets the backend push traces, metrics and logs over the private network without exposing those ports to the internet. The collector also scrapes node_exporter and podman-exporter on the application server over the same private network.


## Containers

The Compose configuration lives in `compose/`, split into per-server projects in `apps/` and shared services in `shared/`.

`apps/movie-reservation.yaml` defines the application server. Alongside the proxy, backend and database, it runs `acme-companion`, which obtains and renews TLS certificates from Let's Encrypt. To make startup predictable and surface failures early, services declare health checks, start in dependency order (the backend waits for a healthy database), and a pre-start hook runs `setup-db.sh` to create the database and its users before the backend starts. For security, third-party images are pinned by digest, each service receives only the environment variables it needs, and only the reverse proxy publishes ports.

`apps/monitoring.yaml` defines the observability server. Its data is ephemeral: `otel-lgtm` has no persistent volume, so stored metrics, logs and traces are lost when the container is recreated. Configuration that must survive (the collector config, dashboards and alert rules) is bind-mounted from files that Ansible deploys.

The reverse proxy is used by both servers and the database is also run on its own by the backup and restore scripts, so both are defined once in `shared/` and pulled into the projects that need them with `extends`. The database stores its data in the `dbdata` named volume. A separate `db_backup` service, placed behind the `backup` profile so it never starts with the rest of the stack, is run on demand by resticprofile to dump the database.

## Infrastructure (Terraform)

The application is primarily deployed on Hetzner Cloud, provisioned with Terraform (`terraform/hetzner/`).

The servers share a private Hetzner network and subnet (`192.168.125.0/24`). Each server gets a fixed private IP in the subnet, plus a public IPv4 and IPv6 address. A Hetzner Cloud Firewall attached to the servers allows only SSH, HTTP, HTTPS and ICMP from the internet. It filters public traffic only, so traffic between servers on the private network is controlled by firewalld on each host.

Servers are created from the CentOS Stream 10 image and bootstrapped with cloud-init, which sets the hostname, disables root and password login, and creates the `ansible` user with passwordless sudo and an authorized SSH key. Terraform waits for cloud-init to finish before treating a server as ready.

Backups are stored in a private bucket in Hetzner Object Storage (S3-compatible), managed with the MinIO provider. Versioning is enabled so that overwritten or deleted backups can be recovered, and a lifecycle policy expires old versions after 30 days and cleans up incomplete uploads.

Terraform passes server details to Ansible through inventory resources (`ansible_host`, `ansible_group`), which Ansible reads with the `cloud.terraform` inventory plugin. Terraform state is currently stored locally. The plan is to move it to an S3 backend so that deployments can run from GitHub Actions.

A libvirt module (`terraform/libvirt/`) provisions equivalent VMs locally. Provisioning works, but the Ansible configuration is not maintained for it, so a full local deployment may fail (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).

## Configuration (Ansible)

Each server is configured by running the `ansible/site.yml` playbook. Per-server settings live in `ansible/inventory/group_vars/terraform.yml`, under the `servers` key.

Environment variables come from two places. Static values are set per server in `run_env`. Values that are generated, secret or shared between servers (such as the collector's private IP) are defined once in the `pre_tasks` of `site.yml`, and each server opts into the ones it needs by listing them in `dynamic_env`. The two are merged and written to that server's `.env.prod`.

Servers are matched to their settings by position: the first host in the inventory gets `servers.0`, the second gets `servers.1`, and so on. This relies on the inventory order staying the same (see [decisions](decisions.md#servers-identified-by-position-not-by-role) for why, and its limits).

Most of the work is done by roles. The `pre_tasks` and `post_tasks` prepare the host for them and finish what they set up:

- **`pre_tasks`:** build the environment, allow unprivileged processes to bind to port 80, generate node_exporter's TLS certificate.
- **`post_tasks`:** open firewall ports, fix certificate permissions, take an initial backup, restart node_exporter.

Up to seven roles run against a server, depending on its feature flags:

| Role | What it does |
|---|---|
| `security` | Hardens the server for the internet: system and automatic security updates, Fail2ban for SSH, firewalld. |
| `backup` | Installs restic and resticprofile, schedules database backups to the S3-compatible bucket, and installs the restore script. Application server only. |
| `run` | Creates DNS records so each service is reachable at its domain name, installs Podman and Docker Compose, deploys the server's Compose project (restoring the database first if requested), and sets up GitHub-based continuous deployment where enabled. |
| `prometheus.prometheus.node_exporter` | External role from the Prometheus community collection. Installs node_exporter for host metrics, with TLS and basic auth. |
| `podman-exporter` | Installs prometheus-podman-exporter for per-container metrics. |
| `observability` | Provisions Grafana dashboards and alerting (Discord contact point and backup alert rules). Monitoring server only. |
| `common` | Shared tasks used by other roles, such as restarting a service and verifying it came up. |

## Secrets

Secrets are kept out of the repository and pulled in at deploy time from sources on the operator's machine:

- **`pass`:** passwords for the database, admin user, Grafana, node_exporter and the restic repository.
- **Bitwarden (`bw`):** API credentials, namely the Hetzner token and the Object Storage keys.
- **`gh`:** the GitHub token, used to configure continuous deployment.
- **`ansible/inventory/group_vars/all/secret.yml`:** other private values, such as the Discord webhook. This file is gitignored; `secret.yml.example` shows its structure.

Ansible reads `pass`, Bitwarden and `gh` through the `pipe` lookup plugin, and Terraform reads Bitwarden through `external` data sources.

On the servers, secrets end up in files readable only by the deploy user:
- **`.env.prod` (mode 0600):** Compose passes these values to the containers as environment variables.
- **resticprofile's `secrets.env` (mode 0600).**
- **Grafana's alerting configuration:** holds the Discord webhook.

Passing secrets to containers as environment variables is a deliberate trade-off (see [decisions](decisions.md#secrets-pulled-from-password-managers-at-deploy-time)).
