# Deployment

## Prerequisites

<!--
- Local tools and versions (terraform ~1.17, ansible-core >= 2.22, k6, jq, bw, pass, gh).
- Accounts and secrets that have to exist first.
-->

## `deploy.sh` commands

<!--
Table: command | what it runs | when to use it.
provision, configure, restore, cleanup, smoke_test, stress_test, restore_test.
Make the configure vs restore difference loud (see the runbook warning).
-->

## Configuration entry points

<!--
Which files someone changes to deploy their own copy, and what each controls.
-->

## Continuous deployment

<!--
- What happens from a push in the app repo to a new container on the server?
- How does GitHub reach the server? (deploy key, SSH_ORIGINAL_COMMAND, redeploy.sh)
-->

## Rollback

<!--
- What triggers an automatic rollback in redeploy.sh?
- Why does the downgrade use the *failed* image rather than the previous one?
- How do you roll back by hand?
- What does the pre-deploy backup protect against that rollback doesn't?
-->
