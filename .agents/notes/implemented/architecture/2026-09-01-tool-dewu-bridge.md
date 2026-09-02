# Agent Note: dewu-bridge thin tool plugin

Status: implemented

English | [中文](2026-09-01-tool-dewu-bridge.zh.md)

## Problem

The Dewu image-search bridge (`D:\hyk_sort\workspace\dewu-bridge`, a single-file Python CLI driving the USB-tethered phone over `adb`) only ran from a terminal. The LAN gateway deploys one Host process per tenant on the same machine that hosts the phone, so any tool wrapper must serialize every caller against one physical device, and the phone workflow can be blocked by risk-control screens that only a human can clear.

## Decision

`packages/experimental/tool-dewu-bridge` registers one model-facing tool, `dewu_image_search`, as a private experimental package. The tool is a thin `ctx.subprocess` Consumer: it spawns `python bridge.py search <img> --auto --json` under the configured `bridgeRoot` and maps the bridge's exit-code contract onto tool outcomes. No Dewu API is reverse-engineered and bridge.py stays an independent repository; DSH only calls it.

Concurrency and failure mapping are split by ownership. The cross-process phone lock lives in bridge.py (the phone is the bridge's resource), serializing tenant Host processes and manual terminal runs under one lock file; the tool treats bridge exit 3 as retry-with-`lockRetryMs` up to `lockWaitMs`, then a loud busy error. Exit 2 surfaces the bridge's Chinese reason plus the blocked-screenshot path with a human-in-the-loop hint — the tool never attempts to bypass risk control. Machine readability is a `--json` flag on bridge.py's `search`/`check` that keeps stdout to one JSON line and routes human output to stderr, instead of parsing the human log.

The tool reads and writes `bridgeRoot`/`inboxDir` through `node:fs/promises`, a deliberate bypass of `ctx.fs` (confined to the tenant sandbox root) limited to the two configured directories. Image attachment is three-mode (`auto`/`always`/`never`): the canonical value carries saved image metadata, `render` emits image blocks only when the calling route declares image input or `always` forces it, and `presentResult` always shows the images on the UI card from persisted `tool/result.meta` — model visibility and user visibility are separate decisions.

## Consequences

- Every deployment machine enabling the tool must host the bridge checkout and the phone; other installs simply never compose the plugin.
- Concurrent tenants queue behind the bridge lock; a busy call inside `lockWaitMs` is a wait, and beyond it is a loud failure, never a silent drop or a double drive of the phone.
- Risk-control screens, selector drift, and device-offline failures surface verbatim to the model with the blocked-screenshot path, so a human clears them and the model may explain the stop.
- Image attachment reuses the durable attachment store; admission refusals degrade to fewer images instead of failing the text result.
- The `node:fs/promises` bypass of `ctx.fs` is accepted only inside the two configured directories; any wider filesystem need belongs to a different package.

## Alternatives considered

**Expose bridge.py as an HTTP service.** The bridge is a stateless wrench, not a server; a resident service adds lifecycle and a new failure mode without removing any serialization need.

**Lock in the tool.** Tenant Host processes are separate Node processes, so an in-process mutex cannot serialize them; the file lock in bridge.py also covers terminal runs that never see the tool.

**Move bridge.py into the repo.** ADB real-device tooling evolves with the Dewu app's UI and stays calibrated out-of-band; vendoring it would couple harness releases to phone-side churn.
