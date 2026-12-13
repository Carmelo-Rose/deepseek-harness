# Agent Note: Remove hosted feature requests

Status: implemented

English | [中文](2026-12-10-remove-hosted-feature-requests.zh.md)

## Problem

The hosted Web sidebar could open a form that created a GitHub Issue through server-held credentials. That path is no longer part of the product.

## Decision

`@deepseek-ai/dsh-client-ui-feature-request` is absent. The Web bundle does not mount `ui-feature-request`. Connection no longer registers `/api/feature-requests/availability` or `/api/feature-requests/submit`. The client slot catalog has no feature-request occupant. Release smoke fails when a **提需求** button is still visible. The 2026-10-14 release-note sentence stays as the record of that day's announcement. Deployments remove the old plugin id by the [upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.2/remove-hosted-feature-requests/guide.md).

## Alternatives considered

**Leave the plugin installed and disabled.** The package, routes, credential reference, and opt-in config would remain available for a later enablement. The requested removal deletes that path.

**Keep the sidebar control and stop creating Issues.** Users would still see an entry that cannot submit. The entry and the write route leave together.

## Consequences

Users submit ideas outside this application. A patch that still names `ui-feature-request` fails to load that entry until the block is deleted. Reintroducing in-app submission requires a new package and a new decision. `packages/bundle/web-app/tests/feature-request-absent.spec.ts` and `packages/extensions/cordis-client-runner/tests/feature-request-catalog.client.spec.ts` fail if the shipped composition or slot catalog grows the entry back.
