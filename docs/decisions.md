# Design decisions

Each entry records what was chosen, why, what else was considered, and what it costs. Several were written after the fact and are marked *retrospective*.

## Scope

### One application server

**Decision:** The application runs on a single server, without high availability.

**Why:** The app is a small learning project with no real users. Running several servers would mean a load balancer, a replicated or external database, and shared session handling, all of which add cost and complexity for availability nobody needs yet.

**Alternatives:** Several app servers behind a load balancer, with a managed or replicated database.

**Trade-offs:** If the server fails, the app is down until it is restored (about 1.5 hours in the [first drill](incidents/2026-12-19-dr-drill.md)), and up to a day of data can be lost. Deployments briefly interrupt service. Backups, a tested restore and a runbook are the mitigation. High availability becomes worth it once real users depend on the app.

### Compose on VMs

**Decision:** Containers run with Docker Compose on plain virtual machines.

**Why:** With one application server, Compose covers everything needed (service definitions, networks, health checks, dependency ordering) in a few readable files. Kubernetes would add a control plane, more concepts and more to operate, without benefits at this size.

**Alternatives:**
- **Kubernetes, k3s or Nomad:** worth it with several servers, or when rolling deployments and automatic rescheduling matter.
- **A PaaS such as Railway or AWS Amplify:** far less operational work, at the cost of vendor lock-in and less control. A sensible choice for teams that want to focus on the application. This project's goal is learning to operate the infrastructure, so it was ruled out.

**Trade-offs:** No rolling deployments, no automatic rescheduling to another node, and moving to Kubernetes later means rewriting the deployment.

### Hetzner

**Decision:** Infrastructure runs on Hetzner Cloud.

**Why:**
- **European provider:** a German company with EU data centres, which keeps data out of reach of non-EU laws such as the US CLOUD Act.
- **Low, predictable prices:** easy to budget for a personal project.
- **Simple:** in my experience, easy to use compared with other German providers, with a good API and a Terraform provider.

**Alternatives:** AWS, Azure or GCP; other European providers.

**Trade-offs:** Few managed services. There is no managed database, secrets manager or key management service, so backups, secrets handling and monitoring are built and run by hand in this project.

## Provisioning

### Terraform (retrospective)

**Decision:** Infrastructure is defined and provisioned with Terraform.

**Why:** It is the most widely used infrastructure-as-code tool, with providers for everything this project needs (Hetzner, S3-compatible storage, Ansible inventory, libvirt) and plenty of documentation and examples. Being the common choice in job descriptions also made it the obvious tool to learn.

**Alternatives:**
- **OpenTofu:** the open-source fork created after Terraform's 2023 licence change; largely compatible. Not evaluated at the time.
- **Pulumi:** infrastructure in general-purpose languages instead of HCL.

**Trade-offs:** Terraform is no longer open source (Business Source License). State must be stored and protected, and it currently sits on one machine and contains credentials (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).

## Configuration

### Ansible for server configuration

**Decision:** Servers are configured after creation with Ansible, on top of a minimal cloud-init bootstrap.

**Why:**
- **Fast iteration:** the server configuration is still changing often. With Ansible, a change is applied to the running servers in minutes by re-running the playbook. With immutable images, every change means building a new image, creating new servers from it and moving over to them, which is much slower for small, frequent changes.
- **Stateful single server:** the database lives on the application server's disk, so replacing that server, as the image approach requires, would also mean restoring the database every time.
- **Over shell scripts:** modules describe the desired state ("this package is installed", "this service is running") and are designed to be idempotent, so a playbook can be re-run safely. YAML and Jinja templates keep configuration readable.
- **Over Puppet, Chef and Salt:** agentless, needing only SSH and Python on the servers, and the most widely used of them.

**Alternatives:** Immutable server images built with Packer, replacing servers instead of changing them.

**Trade-offs:**
- **Drift:** servers are modified while running, so they can drift from the code between runs.
- **Partial failures:** a run that fails halfway can leave a server partly configured.
- **Idempotency isn't automatic:** `command` and `shell` tasks are only idempotent if written carefully.
- **When images would win:** reproducible servers tested before deployment and faster startup. That pays off once the configuration is stable, or with many identical servers that are created and destroyed often (for example autoscaling), neither of which applies yet. The application itself already ships as immutable container images; only the host layer is configured in place.

### Servers identified by position, not by role

**Decision:** Ansible matches each server to its settings by position. The first host in the inventory gets `servers.0` (the application), the second gets `servers.1` (monitoring), and cross-server references use `groups['terraform'][0]` and `[1]`.

**Why:** Terraform creates the servers from a count (`vm0`, `vm1`, …), so position was the simplest link between a server and its settings, with no names to define in two places.

**Alternatives:** Role-based groups (for example `app` and `monitoring`) set by Terraform, with references like `groups['monitoring'][0]`, or settings per hostname in `host_vars`.

**Trade-offs:**
- **Implicit:** "server 1 is monitoring" is a convention, not visible in the code.
- **Fragile ordering:** adding or removing a server in the middle shifts every later server onto the wrong settings. Hosts are probably sorted by name as text, so a tenth server (`vm10`) would sort before `vm2`.
- **Role-based groups would make roles explicit**, at the cost of a little more Terraform.

### Secrets pulled from password managers at deploy time

**Decision:** Secrets live in `pass` and Bitwarden on the operator's machine and are read at deploy time: by Ansible through the `pipe` lookup, and by Terraform through `external` data sources. Other private values live in a gitignored `secret.yml`, with a committed `secret.yml.example` showing its structure.

**Why:**
- **Nothing secret in git, not even encrypted:** the repository is public, and git history is permanent. If an encryption key leaked, every past version of every secret would be exposed.
- **Tools already in use:** no new service to run or pay for.
- **Works with both tools:** a shell command that prints a secret works for Ansible and Terraform alike.

**Alternatives:**
- **Encrypted secrets in git**, with SOPS + age or Ansible Vault: one source and CI-friendly, but rejected because of the reason above.
- **A dedicated secrets manager**, such as Bitwarden Secrets Manager, Infisical or Vault: one source, with machine access for CI.

**Trade-offs:**
- **Two sources** with separate unlocking and recovery.
- **Needs the operator at the keyboard:** `pass` and an unlocked Bitwarden vault can't be used from CI.
- **Secrets leak elsewhere:** they end up in Terraform state, in Ansible's output, and in env files on the servers (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).
- **Environment variables in containers:** containers receive secrets as environment variables, because the app reads its configuration from the environment. Anyone who can inspect a container (`podman inspect`) can read them, and child processes inherit them. Mounting them as files instead, with Compose secrets under `/run/secrets`, would avoid that, but the app would have to read files.
- **No rotation process.**
- **Planned:** a move to a dedicated secrets manager.

## Runtime

### CentOS Stream

**Decision:** Servers run CentOS Stream 10.

**Why:** A RHEL-family distribution for SELinux and first-class Podman support (Podman is developed by Red Hat). CentOS Stream was available as a free image on Hetzner.

**Alternatives:** RHEL, AlmaLinux, Rocky Linux; Debian or Ubuntu.

**Trade-offs:** Stream updates continuously and sits *upstream* of RHEL, so packages arrive before RHEL's release testing. One such update (crun) broke Podman (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)). A move to AlmaLinux or Rocky Linux, which follow RHEL's point releases, is planned ([deployment#9](https://github.com/jorge-mells/movie_reservation_deployment/issues/9)).

### Rootless Podman

**Decision:** Containers run under rootless Podman, managed with Docker Compose through Podman's Docker-compatible socket.

**Why:** Rootless is the default way to use Podman, and there is no daemon running as root. If a container is compromised, the attacker is confined to an unprivileged user instead of having root on the host. Podman is also native to the RHEL family.

**Alternatives:** Docker (rootful, or its rootless mode).

**Trade-offs:**
- **Port binding:** binding ports 80 and 443 needed a sysctl change.
- **Lingering:** user services only keep running when the user is set to linger, and missing that caused an [outage](../notes.md).
- **Compatibility:** some Docker tooling expects a rootful socket.

### One user for configuration, containers, backups and deploys

**Decision:** A single `ansible` user runs everything on each server: Ansible's configuration runs, the rootless containers, the backup jobs and CI deploys.

**Why:** Rootless Podman ties containers, their storage and the Podman socket to the user that runs them. A separate deploy or backup user would need access to the Compose files and to another user's Podman socket, which quickly gets complex and fragile with group permissions or ACLs. One user keeps permissions simple.

**Alternatives:**
- **A separate unprivileged deploy user** with shared access through a group or ACLs.
- **Split responsibilities:** an admin user with `sudo` for configuration, and an app user without `sudo` that runs the containers and receives deploys.

**Trade-offs:**
- **Large blast radius:** anything that compromises this user reaches the database volume, every secret on the server and the backup credentials.
- **The user can `sudo` without a password** (set up by cloud-init). If an attacker escapes a container, they become this user and can become root, which undermines the protection rootless containers are meant to give. Splitting the admin user from the app user would fix this ([deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).

### Compose split into per-server projects and shared services

**Decision:** Each server has its own Compose project in `compose/apps/` (`movie-reservation.yaml`, `monitoring.yaml`). The reverse proxy and the database are defined once in `compose/shared/` and pulled in with `extends`.

**Why:**
- **One project per server:** each server runs exactly its own services, selected by `run_compose_app`, with its own `.env.prod`.
- **No duplication:** both servers use the same proxy definition.
- **Database on its own:** backups and restores run Compose against `shared/db.yaml` alone, so they can start and use the database without the rest of the app stack.

**Alternatives:**
- **One Compose file with profiles per server:** a single file, but every server sees every service.
- **Compose's `include`** instead of `extends`, importing whole files rather than single services.
- **Fully separate files** with the proxy copied into each.

**Trade-offs:**
- **Repeated declarations:** `extends` only brings in the service, so volumes and networks must be declared again in each project file.
- **Scattered config:** a service's full configuration is spread over two files.

### nginx-proxy with acme-companion

**Decision:** Traffic enters through nginx-proxy, with acme-companion handling Let's Encrypt certificates.

**Why:** nginx is widely used and well understood. nginx-proxy generates its configuration automatically from each container's environment variables (`VIRTUAL_HOST`, `LETSENCRYPT_HOST`), so adding a service needs no hand-written nginx config, and acme-companion requests and renews certificates alongside it.

**Alternatives:** Caddy or Traefik, which handle certificates themselves.

**Trade-offs:** Two containers instead of one. Both need access to the Podman socket to discover containers, which is a security risk (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)). Traefik's container discovery needs the same access.

## Deployment

### Compose stack deployed by Ansible

**Decision:** Ansible copies the Compose files to each server, writes `.env.prod` and starts the stack with the `community.docker.docker_compose_v2` module, waiting until every service is healthy.

**Why:**
- **One command for everything:** `./deploy.sh configure` takes a bare server to a running, healthy application.
- **Secrets at deploy time:** the environment file, including secrets, is generated where they are available.
- **One tool:** configuring the host and deploying the application don't need separate tooling.

**Alternatives:**
- **Quadlet:** Podman's native way of running containers as systemd units. Starting on boot, restarts and logging come from systemd directly, which suits rootless Podman.
- **Deploys only through CD,** with Ansible preparing the host but never starting the app.

**Trade-offs:**
- **Two deployers:** Ansible and CD both change what runs on the server. `configure` copies the repository's `.env.prod` and resets `IMAGE=` to the committed version, which can undo a newer deploy (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)).
- **Mounted config changes need a manual restart:** `compose up` doesn't notice a changed config file.
- **Survival depends on lingering and restart policies:** surviving reboots and logouts relies on these rather than on systemd units.

### Push-based CD over SSH

**Decision:** New app versions are deployed by GitHub Actions in the app repository, which connects to the server over SSH and runs `redeploy.sh deploy <image>`.

**Why:**
- **Nothing extra on the server:** no agent, runner or webhook service to install and keep running.
- **Feedback in one place:** a failed deploy fails the CI run, right next to the build that produced the image.
- **Restricted key:** Ansible generates the deploy key and installs it with a forced command, so the key can only run the deploy script: no shell, no terminal, no forwarding.
- **Safe deploys:** the script takes a backup first, waits for health checks and rolls back on failure.

**Alternatives:**
- **Pull-based updates:** a tool on the server, such as Watchtower, polls the registry and deploys new images by itself. There's no inbound access, but no pipeline feedback, and rollbacks and migrations are harder to control.
- **GitOps agents** such as Flux or Argo CD: the standard pull model, but built for Kubernetes.
- **A self-hosted GitHub runner on the server (retrospective):** no inbound SSH, but a long-running process with access to the repository's jobs.

**Trade-offs:**
- **SSH open to the internet:** GitHub's runners have changing IP addresses, so port 22 is open to everyone (mitigated by key-only login and Fail2ban).
- **CI holds a key to production**, limited by the forced command.
- **Same user as everything else:** deploys run as the user that owns the whole stack (see [One user for configuration, containers, backups and deploys](#one-user-for-configuration-containers-backups-and-deploys)).

## Data

### Logical dumps

**Decision:** The database is backed up as logical dumps (`mysqldump`), not physical copies of its data files.

**Why:**
- **Fast enough:** the database is small, so dumping and restoring it takes little time.
- **Consistent without stopping writes:** `mysqldump --single-transaction` takes a consistent copy of a running database without extra tooling.
- **Portable:** a dump is plain SQL, so it can be restored into a different MySQL version or on a new server, and it can be read or partly restored by hand. The restore process relies on this: it loads the dump into a freshly created database.
- **Deduplicates well:** dumps are text, so restic only stores what changed between days.

**Alternatives:** Physical backups, which copy MySQL's data files directly, using a tool such as Percona XtraBackup or a filesystem or volume snapshot.

**Trade-offs:**
- **Slow restores at scale:** restoring a dump re-inserts every row and rebuilds every index. For a large database that takes far longer than copying data files back, so physical backups become worth it as the data grows.
- **Load on the database:** dumping reads the whole database. That's negligible now, but it grows with the data.
- **Physical isn't free either:** physical backups are tied to the exact MySQL version and file layout, and need an extra tool that may lag behind new MySQL releases.
- **No point-in-time recovery:** a dump only restores to the moment it was taken. Recovering to any minute in between would need MySQL's binary logs in addition.

### restic and Object Storage (retrospective)

**Decision:** Database dumps are backed up with restic, scheduled by resticprofile, to a Hetzner Object Storage bucket.

**Why:**
- **Native S3 support:** restic writes to S3-compatible storage directly, and the bucket is created and configured in Terraform alongside the rest of the infrastructure.
- **Single static binary:** installed by Ansible from a pinned, checksum-verified release, with no dependencies on the server.
- **Encryption on the server, always on:** the storage provider never sees unencrypted data.
- **Deduplication:** every daily backup is a full snapshot, but only changed data is uploaded.
- **Backup from stdin:** the dump streams straight from MySQL into restic, without being written to disk.
- **resticprofile for everything around it:** scheduling with systemd timers, the hook that tags snapshots with the app image, retention after each backup, and metrics for alerting.

**Alternatives:** Borg with a Hetzner Storage Box. This was not evaluated when the backup setup was built; the comparison was made afterwards.
- **Append-only mode:** Borg can enforce it on the server side, so a compromised application server could add backups but not delete them.
- **Database support:** its usual wrapper, borgmatic, can dump MySQL natively, which would replace the custom `db_backup` container.
- **No S3:** Borg 1.x needs a server running Borg at the other end (such as a Storage Box) and cannot write to S3-compatible storage.
- **Cost isn't the difference:** both options cost a few euros per month at this size.

**Trade-offs:**
- **No deletion protection:** the server's S3 keys can delete backups, and object lock is off (see [deployment#5](https://github.com/jorge-mells/movie_reservation_deployment/issues/5)). Borg's append-only mode would have prevented this by design.
- **One password protects everything:** losing the restic password means losing every backup.
- **No database support in resticprofile:** backing up and restoring MySQL needed a custom container and restore script.
- **Same provider for servers and backups:** if Hetzner or the account becomes unavailable, both are lost together. The common 3-2-1 rule recommends three copies on two kinds of storage with one off-site. This setup has two copies, both at Hetzner, which is acceptable for this project.

### Retention policy

Daily snapshots for two weeks, weekly for two months and monthly for three months, sized to how late a problem could plausibly be noticed. See [backups](backups.md#retention-and-integrity-checks) for the reasoning.

## Observability

### All-in-one observability stack (otel-lgtm) on its own server

**Decision:** Metrics, logs and traces are collected and viewed with Grafana's `otel-lgtm` image, which bundles an OpenTelemetry Collector, Prometheus, Loki, Tempo and Grafana in one container. It runs on a separate monitoring server.

**Why:**
- **One container, preconfigured:** the collector, storage backends and Grafana data sources come wired together, so the app only needs an OTLP endpoint. Getting full observability running took a single Compose service instead of five.
- **OpenTelemetry-native:** the app uses standard `OTEL_*` variables and auto-instrumentation, so switching backends later doesn't require changing the app.
- **Separate server:** monitoring must keep working when the application server fails. In the [drill](incidents/2026-12-19-dr-drill.md), the dashboards and alerts were how the outage was noticed.

**Alternatives:**
- **Separate Prometheus, Loki, Tempo and Grafana containers:** each component tunable and replaceable, at the cost of much more configuration.
- **A hosted service** such as Grafana Cloud's free tier: no monitoring server to run, but data leaves the infrastructure and is subject to the provider's limits.

**Trade-offs:**
- **Not built for production:** Grafana presents the image as meant for development and demos, and individual components can't be tuned or scaled.
- **No persistence:** there is no data volume, so all stored metrics, logs and traces are lost when the container is recreated.
- **One failure point:** if the container stops, all observability stops with it.
- **An extra server** to pay for and maintain.

## Testing

### k6 for smoke, stress and restore tests (retrospective)

**Decision:** API tests are written for k6.

**Why:**
- **Tests are code:** scripts are versioned in the repository and reviewed like everything else.
- **Pass/fail thresholds:** for example "every check passes" or "p95 under 500 ms", which fail the run. That makes the tests usable in CI.
- **Load modelling:** arrival-rate scenarios that ramp requests per second, with an automatic stop when the API passes its limit.
- **Practical extras:** a single binary, and a live web dashboard during stress tests.

**Alternatives:**
- **Locust:** Python, the same language as the app, but heavier for high load.
- **JMeter:** mostly GUI and XML.
- **Simple benchmarking tools** such as `hey` or `wrk`: no scenarios or checks.
- **pytest** for the smoke test only.

**Trade-offs:**
- **JavaScript, but not Node:** the tests are JavaScript while the app is Python, and k6 runs JavaScript in its own runtime, so npm packages can't be used.
- **Runs from the operator's laptop:** stress results include internet latency and are limited by the laptop's resources.
- **Runs against production:** the tests create and remove data on the live API.
