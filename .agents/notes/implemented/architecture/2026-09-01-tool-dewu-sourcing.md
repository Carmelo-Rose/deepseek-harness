# Agent Note: 1688 → Dewu batch sourcing plugin

Status: implemented

English | [中文](2026-09-01-tool-dewu-sourcing.zh.md)

## Problem

`dewu_image_search` ([note](2026-09-01-tool-dewu-bridge.md)) screens one photo a human already holds. The actual sourcing job starts from a 1688 supplier link and asks a different question: which offers in this category does nobody sell on Dewu yet. Three things were missing — no access to the 1688 side of the catalog, Top5 results that carried titles but no images (so same-product identity could not be decided), and no orchestration over many offers. The 1688 side also cannot be scraped from a fresh automated browser without immediately meeting risk control.

## Decision

`packages/experimental/tool-dewu-sourcing` registers two model-facing tools and owns the orchestration; no kernel/tool split, because the loop has exactly one Consumer.

The 1688 side is a second external CLI on the same convention as the first: `catalog.mjs` under `aliBridgeRoot`, spawned through `ctx.subprocess`, one JSON line on stdout, and the same exit-code classification (`2` risk control or an unparseable page with a screenshot, `3` an unusable connection, `1` unexpected). It attaches over CDP to a Chrome a human already logged into 1688 rather than launching its own browser, so the request carries a real profile, real cookies, and a real fingerprint. Page parsing is heuristic by choice — 1688 redesigns often, and a layout change should surface as a `2` exit, not as silently wrong rows.

The exit-code contract is now shared rather than duplicated. `dsh-experimental-tool-dewu-bridge` named-exports `runBridgeSearch`, `readManifest`, `resolveConfig`, `parseBridgeJsonLine`, and a new `BridgeCliError` carrying `exitCode` and `blockedScreenshot`; `runBridgeSearch` takes an `AbortSignal` instead of a `ToolRunContext`, because a background job has no tool execution to hand it. The typed error is what lets a batch distinguish "stop everything, a human must clear this" from "record this offer as failed and continue".

Same-product identity is decided by one Ark vision request per offer carrying six images (the supplier main image plus up to five Top5 crops), not five requests. The verdict is binary: a rank, or `null`. There is no "unsure" bucket, and every unanswerable case — transport failure, unparseable reply, out-of-range rank, missing crop — records the offer as failed, so doubt never reaches `qualified.txt`.

Durability is inverted relative to a log: `state.json` is the source of truth and `report.csv` plus `qualified.txt` are rewritten from it after every offer. The run directory is derived from the source URL and category rather than a timestamp, so re-running the same command resumes the same report and skips the offers already concluded — the recovery path a risk-control stop requires.

Throttling and stopping are explicit. `--post-count 0` removes the paged-result scroll from every search. Each device worker waits `searchGapMs` ±40% between its own offers. A Dewu `2` exit or a missing serial retires only that worker and returns the in-flight offer to the remaining phones. A 1688 catalog `2` still fails the whole run. Nothing retries a block or touches a captcha.

## Consequences

- A deployment enabling this plugin must host both bridge checkouts, the USB phone, and a browser someone keeps logged into 1688; other installs never compose it.
- A batch costs one full bridge search per offer and up to `judgeAttempts` Ark requests for offers with comparable Top5 results; retryable failures repeat only the judgement. An empty `devices` list stays one serial worker; a list of serials runs that many workers. `defaultLimit` is `3` while the cadence is being proven.
- `runBridgeSearch`'s signature changed from `ToolRunContext` to `AbortSignal`. Its only in-repo caller is the bridge tool's own `execute()`, updated in the same change; the exit-2 and exit-3 messages the bridge tool surfaces are unchanged, so its behavior tests still pin the same text.
- `BridgeCliError` subclasses `Error` and preserves the existing messages, so callers that only read `message` are unaffected.
- The report tree and both bridge trees are read and written through `node:fs/promises`, extending the bridge tool's accepted `ctx.fs` bypass to `reportRoot` and the catalog run directories.
- Risk control remains a human step on both sides, and the run leaves the evidence (screenshot paths, copied result pages) needed to clear it.
- `job_output` embeds up to ten qualified offers as markdown main-image paths plus 1688 links so the assistant reply can show the gallery in Web chat; Windows report paths use forward slashes inside `![](...)` so CommonMark does not eat backslash escapes, and `AssistantMarkdown.localPathMediaUrl` accepts Host drive paths for `/api/file`. Chat renders those images as thumbnails with click-to-enlarge ([note](../feature/2026-09-17-markdown-image-thumbnail-lightbox.md)).
- Catalog calls with `autoStartChrome` (default on) probe CDP first and may launch `start-chrome-1688.cmd` when the port is down; the Host login scheduled task keeps the same profile warm across reboots. Neither path clears a captcha or creates a fresh 1688 login. Because the Host runs in session 0, the deployment sets `chromeStartTask` so auto-start triggers that interactive task (Chrome lands on the desktop); without a task, auto-start refuses in session 0 rather than spawning an invisible, un-loginable Chrome that also holds the profile lock. The starter passes `--restore-last-session` so the session-only `unb`/`_nk_` cookies survive a Chrome restart.

## Alternatives considered

**Reverse-engineer the 1688 catalog API.** It is signed and actively defended; a signature-forging client is exactly the pattern risk control is built to catch, and it would put the account at risk for a one-machine internal workflow.

**Launch a fresh automated browser.** A clean profile with an automation fingerprint meets a verification page almost immediately. Attaching to the human's already-logged-in Chrome is what makes the traffic ordinary.

**Judge each candidate in its own request.** Five times the calls for the same verdict, and it loses the comparison the model actually needs: which of these five, if any, is the same object.

**Timestamped run directories.** They read better in a listing but break resume, which is the whole point of `state.json` after a risk-control stop.

**Add a batch subcommand to `bridge.py`.** Three offers screened serially do not need one, and a batch inside the bridge would move the stop-on-block decision away from the orchestrator that owns the report.
