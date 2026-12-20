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

The database and reverse proxy are used by both servers, so they are defined once in `shared/` and pulled into each project with `extends`. The database stores its data in the `dbdata` named volume. A separate `db_backup` service, placed behind the `backup` profile so it never starts with the rest of the stack, is run on demand by resticprofile to dump the database.

## Infrastructure (Terraform)

The application is primarily deployed on Hetzner Cloud, provisioned with Terraform (`terraform/hetzner/`).

The servers share a private Hetzner network and subnet (`192.168.125.0/24`). Each server gets a fixed private IP in the subnet, plus a public IPv4 and IPv6 address. A Hetzner Cloud Firewall attached to the servers allows only SSH, HTTP, HTTPS and ICMP from the internet. It filters public traffic only, so traffic between servers on the private network is controlled by firewalld on each host.

Servers are created from the CentOS Stream 10 image and bootstrapped with cloud-init, which sets the hostname, disables root and password login, and creates the `ansible` user with passwordless sudo and an authorized SSH key. Terraform waits for cloud-init to finish before treating a server as ready.

Backups are stored in a private bucket in Hetzner Object Storage (S3-compatible), managed with the MinIO provider. Versioning is enabled so that overwritten or deleted backups can be recovered, and a lifecycle policy expires old versions after 30 days and cleans up incomplete uploads.

Terraform passes server details to Ansible through inventory resources (`ansible_host`, `ansible_group`), which Ansible reads with the `cloud.terraform` inventory plugin. Terraform state is currently stored locally. The plan is to move it to an S3 backend so that deployments can run from GitHub Actions.

A libvirt module (`terraform/libvirt/`) provisions equivalent VMs locally. Provisioning works, but the Ansible configuration is not maintained for it, so a full local deployment may fail (see [known issues](known-issues.md)).

## Configuration (Ansible)

<!--
- site.yml flow: preflight → pre_tasks → roles → post_tasks.
- One line per role: security, backup, run, node_exporter, podman-exporter, observability, common.
- How do per-server settings and dynamic env vars get into .env.prod?
-->

## Secrets

<!--
- Where each secret comes from (pass, Bitwarden, gh) and where it ends up on the server.
- What is never committed, and how is that enforced? (.gitignore entries)
-->
