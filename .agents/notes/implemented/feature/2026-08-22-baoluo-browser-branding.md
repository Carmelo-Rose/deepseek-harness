# Agent Note: Baoluo browser branding

Status: implemented

English | [中文](2026-08-22-baoluo-browser-branding.zh.md)

## Problem

The Web client showed the former fish mark in generic and official brand slots, the browser favicon, and the install manifest. The brand implementation on the current branch has independent sidebar and conversation slots that the older `trae` implementation does not contain.

## Decision

`apps/web/public/baoluo-logo.png` is the shared browser-visible mark. The Web entry document and manifest use it for the favicon and install icon, while the default browser title is `Baoluo Harness`; `DSH_CLIENT_TITLE` continues to override that default for a configured build.

`BrandWordmark`, the generic sidebar fallbacks, and the generic conversation hero fallback render the Baoluo mark and name. The official brand plugin fills the existing slots with the same PNG mark and a Baoluo Harness wordmark. The home hero applies the former hover wobble to the Baoluo logo only when the device supports hover and the user has not requested reduced motion. The existing slot names, requested logo sizes, and `BrandWordmark` `includeMark` option remain available to deployment-specific brand implementations.

## Alternatives considered

- **Cherry-pick the `trae` branding commit unchanged:** Rejected because it conflicts with the current branch's slot-based brand composition and would overwrite newer runtime behavior.
- **Replace only the favicon and manifest icon:** Rejected because the sidebar and empty conversation would still show the former mark.
- **Remove the brand slots and hard-code the new mark:** Rejected because deployment packages use the slots to provide their own brand presentation.

## Consequences

The browser shell, generic fallback UI, and official build show the same Baoluo asset. The home hero logo retains its brief hover response without animating for reduced-motion users. Builds that serve the client must retain `/baoluo-logo.png` at the public root. Existing deployments may still set `DSH_CLIENT_TITLE` or register brand slot occupants without changing the shared default asset.
