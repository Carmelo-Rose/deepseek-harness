---
description: "The model-facing `dewu_image_search` tool: pushes a product photo through the external dewu-bridge CLI (USB-tethered Android + adb) and returns Dewu image-search results with screenshots, for users and maintainers choosing or configuring the LAN deployment."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-dewu-bridge

English | [中文](README.zh.md)

The model-facing `dewu_image_search` tool drives the external dewu-bridge CLI (`bridge.py`, a USB-tethered Android phone over `adb`) to run the Dewu app's image search and return the Top5 plus post-Top product cards with the result screenshot and cropped product images. The vendor call lives directly inside this package's `execute()` as a `ctx.subprocess` spawn (a standalone single-purpose tool plugin, no capability seam). Experimental and private: it exists for the LAN deployment whose machine also hosts the bridge checkout and the phone.

## Summary

`dsh-experimental-tool-dewu-bridge` gives the model the `dewu_image_search` tool: one call pushes a query image (an explicit host path, or the latest user-attached session image materialized into `inboxDir`) through `bridge.py search --auto --json`, waits for the Dewu result grid, and returns the Top5 and post-Top cards as Chinese text plus the result screenshot and product crops as durable image attachments. The phone is one physical resource shared by every tenant Host process, so bridge.py owns a cross-process lock file; the tool retries exit 3 (busy) within `lockWaitMs` and maps exit 2 (risk control, selector staleness, device offline) to a tool error that carries the reason and the blocked-screenshot path. Choose it only on the deployment machine that hosts both the bridge checkout and the USB phone. No runtime invariant companion is published; the package registers one stateless tool whose only side effects are the bridge subprocess and durable attachment writes owned by their own services, beyond the tool registry's own contracts.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `dewu_image_search` | `imagePath` (optional absolute host path), `postCount` (optional integer override) | Spawns `python bridge.py search <img> --auto --json` under `bridgeRoot`. Omitting `imagePath` materializes the latest user-attached session image into `inboxDir` first. Retries bridge exit 3 (phone lock held) within `lockWaitMs`, maps exit 2 to a tool error carrying the reason and blocked-screenshot path, and on success returns the run's card arrays plus durably attached images. |

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `bridgeRoot` | `D:\hyk_sort\workspace\dewu-bridge` | dewu-bridge checkout root; child cwd for bridge.py. |
| `python` | `python` | Python executable (bare PATH name or absolute path), resolved via `ctx.subprocess.resolveExecutable`. |
| `inboxDir` | `<bridgeRoot>\out\inbox` | Directory where session-attachment query images are written. |
| `postCount` | `3` | `--post-count` forwarded to bridge.py; the per-call argument overrides it. |
| `waitTimeoutSec` | `35` | `--timeout` (seconds) forwarded to bridge.py. |
| `timeoutMs` | `240000` | Whole-call budget attached as `ToolDefinition.timeoutMs`. |
| `lockWaitMs` | `180000` | Total time to keep retrying while another caller holds the phone lock. |
| `lockRetryMs` | `3000` | Delay between phone-lock retries. |
| `attachImages` | `auto` | `auto` attaches images to the model only when the calling route declares image input; `always` forces them; `never` skips attaching entirely. |

```yaml
- id: tool-dewu-bridge
  name: '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
  config:
    bridgeRoot: !!js process.env.DEWU_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\dewu-bridge'
```

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`dewu_image_search` schema](../../../docs/tool-catalog.md#deepseek-aidsh-experimental-tool-dewu-bridge).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Config-driven `timeoutMs` changes or plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

A successful call returns a Chinese text summary (Top5 and post-Top cards as `rank. title price sales` rows, the run id, and an empty-result note) followed, when `attachImages` admits them, by image blocks for the result screenshot and post-Top crops; a text-only model receives the same summary with a pointer to the tool card instead. Persisted `tool/result.meta` carries the image attachment metadata, so the UI card always shows the images regardless of model visibility. Bridge failures (risk control with a blocked screenshot, selector staleness, device offline, lock still held after `lockWaitMs`) return `Error: <message>` and `isError`, so the session model may explain and stop. An abort surfaces as a tool error rather than a rewritten vendor failure.

#### Token effect

Only the retained result or error adds tokens; resent until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Single phone, cross-process lock** — bridge.py serializes every caller (tenant Host processes and manual terminal runs) with a lock file under its `out/`; concurrent tool calls queue up to `lockWaitMs` and then fail with an explicit busy error.
- **Human-in-the-loop risk control** — captcha and risk-control screens stop the bridge by design; the tool reports the reason and the `blocked.png` path instead of bypassing them.
- **Selector staleness** — Dewu app updates can break `selectors.json`; the tool surfaces the bridge's calibration hint (`bridge.py inspect`) rather than auto-healing.
- **Deliberate sandbox bypass** — `bridgeRoot`/`inboxDir` are read and written through `node:fs/promises` because `ctx.fs` is confined to the tenant sandbox root; the bypass is limited to those two configured directories.
- **No Chip/Dock UI, batch scan, or persistent search index** — those stay deferred to a later phase (`ui-dewu-bridge` and friends).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The bridge stays an independent repository: DSH only calls `bridge.py` with `--auto --json` and never parses its human output. Tests spawn a JavaScript fixture through `node` under a `.py` name so the exit-code contract replays without Python or a phone; end-to-end verification requires the real phone on the deployment machine.

</details>
