---
description: "The experimental group map: pre-stable prototypes that are private by default, with explicit public Agent Teams packages."
kind: "package-group"
---

# packages/experimental

English | [中文](README.zh.md)

## Summary

The experimental group contains prototype capabilities whose contracts can change and carry no support promise. Packages are private by default; the five Agent Teams packages are published opt-in exceptions under their existing `@deepseek-ai/dsh-experimental-*` names. The group also holds the private cross-realm Inspector, CPython subprocess backend, and browser-worker preview packages. Released products outside this group must not depend on experimental packages.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`agent-team-profile`](agent-team-profile/README.md) | Published opt-in profile layer for Agent Teams | — |
| [`agent-team`](agent-team/README.md) | Named teammates with durable messages and a shared task board | `ctx.agentTeams` |
| [`agent-team-web-profile`](agent-team-web-profile/README.md) | Published opt-in Web layer for Agent Teams | — |
| [`client-ui-agent-team`](client-ui-agent-team/README.md) | Team roster, task board, and teammate navigation for Web | — |
| [`inspector`](inspector/README.md) | Cross-realm CDP hub for Host debugging, Client Runtime inspection, network capture, and Cordis trees | `ctx.inspector` |
| [`tool-agent-team`](tool-agent-team/README.md) | Ten tools that let the model create, message, and coordinate teammates | registers scoped tools on `ctx.tools` |
| [`tool-dewu-bridge`](tool-dewu-bridge/README.md) | Dewu image search over the USB-tethered phone through the external bridge.py CLI | registers `dewu_image_search` on `ctx.tools` |
| [`tool-dewu-sourcing`](tool-dewu-sourcing/README.md) | Batch 1688 → Dewu screening: supplier catalog, per-offer image search, Ark same-product judgement, report files | registers `alibaba_catalog` and `dewu_sourcing_run` on `ctx.tools` |
| [`tool-luopan`](tool-luopan/README.md) | Read-only Douyin Compass board over the external luopan collector's compass.db: rounds, rank events, a full-board slice with adjacent-round ranks, and one product's trend | registers `luopan_runs`, `luopan_events`, `luopan_board`, and `luopan_product` on `ctx.tools` |
| [`ui-tool-luopan`](ui-tool-luopan/README.md) | Web list cards for `luopan_events` and `luopan_board`: per-row thumbnail plus current, previous, and rank-delta columns | — |
| [`webworker-packer`](webworker-packer/README.md) | Builds the gzip-compressed VFS image consumed by the browser worker preview | library and CLI — no ctx key |
| [`webworker-runtime`](webworker-runtime/README.md) | Runs the harness plugin tree inside a dedicated browser worker | library and worker entry — no ctx key |

-----

<a id="related-documentation"></a>
## Related documentation

- [Experimental package decision](../../.agents/notes/implemented/architecture/2026-08-18-experimental-agent-teams-packages.md) — private defaults, public Agent Teams exceptions, and dependency isolation.
- [Agent Teams subsystem](../../docs/subsystems/agent-team.md) — durable Team types and the `ctx.agentTeams` service API.
- [Experimental subtree rules](AGENTS.md) — what experimental status does and does not relax.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
