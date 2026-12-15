### Important
- do not run docker with --remove-orphans!!! that ends up deleting images you might not want deleted

## Weird Stuff and Bugs I'm not properly making issues for
- dnf upgrade not being idempotent is a pain. I just installed podman and a new update to crun breaks stuff. apparently it's related to this issue: https://github.com/podman-container-tools/podman/pull/30243
- maybe try limiting package repos to like dated repos so you are not surprised by upgrades on latest that break everything. problem is security updates which you can still leave on, but for everything else use dated upgrades which you manually vet and move. you might have to change distros for that.
- your dashboards don't show info about the monitoring node. fix that.

## Outages
- monitoring stack and app went down due to them being shutdown because of loginctl lingering.
- monitoring stack not starting at all because acme-companion cannot get the nginxproxy container to reload it's config

## Decisions
- use podman rootless. It is much secure than docker since containers are not run via root sockets meaning compromised containers do not compromise the entire system. However it is trickier to get working right. Some tasks can only be done by root(a classic one is creating a listening service on port 80 and 443 which apparently needs root but can be modified by sysctl; also the lingering thing)
- use a different user for redeploying. I tried that but it gets complex very fast. This separate user needs access to the docker compose files and to the docker socket in some way. you could create a group, but that gets complex and messy very fast because it's podman rootless
