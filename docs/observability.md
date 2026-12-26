# Observability

## Overview

<!--
- What signals are collected (metrics, logs, traces), from where, and where you look at them.
- Diagram: app (OTLP) and exporters → collector on server 1 → Grafana → Discord.
-->

## Telemetry pipeline

<!--
- App: OpenTelemetry auto-instrumentation via the OTEL_* env vars. Why OTEL_SEMCONV_STABILITY_OPT_IN?
- node_exporter: why TLS and basic auth? Why listen on the private IP only?
- podman-exporter: what it adds over node_exporter.
- otel-collector-config.yaml: what each scrape job does.
-->

## Dashboards

<!--
- Node Exporter Full, Podman, and your own RED metrics dashboard: what question each answers.
- What do R, E and D stand for, and why those three?
- Screenshot of each.
-->

## Alerting

<!--
- Discord contact point: how the webhook is provisioned and kept secret.
- Each alert rule: what it checks, the threshold, `for`, and noDataState.
- Why does a lost server show up as a "failed backup"? (see the runbook's known gaps)
- Screenshot of an alert firing and resolving.
-->

## Access and security

<!--
- Who can reach Grafana, and how? (GF_AUTH_ANONYMOUS_ENABLED, reverse proxy)
- Open items from notes.md: exposure to the internet, podman-exporter without TLS.
-->
