# Notes

> **Scratchpad.** These are my raw working notes: unpolished thoughts, half-finished ideas and things to look into, written quickly rather than well. Finished versions are moved into [`docs/`](docs/README.md), which is the place to read about this project.

### Important
- do not run docker with --remove-orphans!!! that ends up deleting images you might not want deleted

## Weird Stuff and Bugs I'm not properly making issues for
- dnf upgrade not being idempotent is a pain. I just installed podman and a new update to crun breaks stuff. apparently it's related to this issue: https://github.com/podman-container-tools/podman/pull/30243
- maybe try limiting package repos to like dated repos so you are not surprised by upgrades on latest that break everything. problem is security updates which you can still leave on, but for everything else use dated upgrades which you manually vet and move. you might have to change distros for that.
- your dashboards don't show info about the monitoring node. fix that.
- apparently otel-lgtm is super insecure. go through it one more time and close all the holes. i just realised my dashboards are exposed to the internet and anybody can see them.

## Outages
- monitoring stack and app went down due to them being shutdown because of loginctl lingering.
- monitoring stack not starting at all because acme-companion cannot get the nginxproxy container to reload it's config

## Decisions
- use podman rootless. It is much secure than docker since containers are not run via root sockets meaning compromised containers do not compromise the entire system. However it is trickier to get working right. Some tasks can only be done by root(a classic one is creating a listening service on port 80 and 443 which apparently needs root but can be modified by sysctl; also the lingering thing)
- use a different user for redeploying. I tried that but it gets complex very fast. This separate user needs access to the docker compose files and to the docker socket in some way. you could create a group, but that gets complex and messy very fast because it's podman rootless

## Events
- trying out a disaster recovery situation. scenario: a vibe coder opened the hetzner console. wanted to check why the server wasn't working. and thought, what if i just delete the server and recreate it again for some reason. server deleted. website times out. dashboard panels begin failing. most show no data; graphs begin to have gaps in them. alerts fire. the backup alert apparently still fires since prometheus on the server is no longer sending metrics. how do we figure this out though? from the dashboards there's nothing. trying the website times out, then trying to ssh would also fail and then we go to the console and see that the server is not even up. time to restore service. restore took about 2 hours. since this is the first dr, this was expected to fix bugs in the ansible playbook. ideally we'd ssh and manually fix the script to restore the db. status updates were posted fairly regularly even while debugging docker compose issues. main problem was figuring out the command to setup the database, since that happens in the app instead of in the db. current fix still hacky but works. all service is back up. there's a slight issue however where backup is not really checked for whether it works or not. dashboards back up; site works again. data confirmed to be back.
