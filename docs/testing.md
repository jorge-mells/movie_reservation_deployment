# Testing

<!-- One line: what's tested automatically, and what isn't yet (Terraform, Ansible). -->

## Smoke test

<!--
- What does tests/smoke-test.js check, and when should you run it?
- Why are the thresholds so strict (every check, zero failed requests)?
-->

## Stress test

<!--
- How the stepped load works (START_RATE, STEP, MAX_RATE) and why it aborts itself.
- What did you learn about the API's limits? Results and a screenshot of the k6 dashboard.
- Why does it clean up its own data in teardown?
-->

## Restore test

<!--
- seed vs verify mode, and why seeding is idempotent.
- What is the canary, and why is it enough to trust a restore?
- Why must seed-manifest.json never be committed?
-->
