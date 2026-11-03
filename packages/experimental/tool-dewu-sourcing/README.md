---
description: "The model-facing `alibaba_catalog` and `dewu_sourcing_run` tools: batch-screen a 1688 supplier catalog against Dewu image search and leave a CSV report of the offers Dewu does not already sell, for users and maintainers choosing or configuring the LAN deployment."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-dewu-sourcing

English | [中文](README.zh.md)

Two model-facing tools screen 1688 supplier catalogs and direct product links for products nobody sells on Dewu yet. `alibaba_catalog` reads a factory or catalog page through the external `catalog.mjs` CLI, which attaches over CDP to a Chrome a human already logged into 1688. `dewu_sourcing_run` starts one mixed-source batch as a `ctx.jobs` task: resolve offers → one `dewu-bridge` image search per offer → one vision judgement per offer → report files on disk. Experimental and private: it exists for the LAN deployment whose machine hosts both bridge checkouts, the USB phone, and the logged-in browser.

## Summary

Orchestrate two external CLIs and one vision model into one screening pass. `alibaba_catalog` without a `category` returns the page's category list so the model can ask which to screen; with one it returns the collected offers and their downloaded main-image paths. `dewu_sourcing_run` screens those offers strictly one at a time, judging each through the Dewu bridge and a vision model: a rank means the product already sells on Dewu, `null` means the offer qualifies, and anything unanswerable is recorded as failed. The report is rewritten after every offer; a rerun resumes from `state.json`. Mount it only where both bridges live.

## Table of Contents

- [Tools](#tools)
- [Config](#config)
- [Report files](#report-files)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tools"></a>
## Tools

| Tool | Args | Behavior |
|---|---|---|
| `alibaba_catalog` | `url` (required), `category` (optional), `limit` (optional integer) | Spawns `node catalog.mjs categories\|list … --json --cdp <cdpEndpoint>` under `aliBridgeRoot`. Without `category` it returns the category rows and the result text tells the model to hand that list to the user instead of guessing. With `category` it returns the offers read back from the run's `catalog.json`, including the absolute main-image path of each. Returns synchronously. |
| `dewu_sourcing_run` | `sources` (required array) | Starts one background `ctx.jobs` task of kind `dewu-sourcing` and returns its job id immediately. A catalog source carries `url`, `category`, and an optional per-catalog `limit`; a product source carries its detail `url` and needs no category. The normalized batch may resolve at most 200 offers. Read the result with one `job_output` after the in-session completion notice. |

-----

<a id="config"></a>
## Config

The gateway model policy can select a Qianwen vision judge for each sourcing job; its model and credential are fixed when the job starts.

| Key | Default | Meaning |
|---|---|---|
| `aliBridgeRoot` | `D:\hyk_sort\workspace\ali-bridge` | ali-bridge checkout root holding `catalog.mjs`; child cwd for the CLI. |
| `node` | `node` | Node executable that runs `catalog.mjs`, resolved via `ctx.subprocess.resolveExecutable`. |
| `cdpEndpoint` | `http://127.0.0.1:9222` | CDP endpoint of the human-logged-in Chrome, forwarded as `--cdp`. |
| `autoStartChrome` | `true` | When CDP is down, launch `chromeStartCmd` (default `aliBridgeRoot/start-chrome-1688.cmd`) and wait before running `catalog.mjs`. Login cookies still come from the Chrome profile; a captcha still needs a human. |
| `chromeStartCmd` | _(empty)_ | Absolute CDP Chrome starter path; empty uses `aliBridgeRoot/start-chrome-1688.cmd`. |
| `chromeStartTask` | _(empty)_ | Windows scheduled task (`/RU <user> /IT`) that runs the starter on the logged-in desktop. Set it when the Host runs in session 0: a Chrome spawned from there is invisible and cannot be logged in to, so without a task auto-start refuses in session 0. |
| `cdpReadyTimeoutMs` | `30000` | How long to wait for CDP after an auto-start attempt. |
| `dewu` | (the bridge package's own defaults) | `dsh-experimental-tool-dewu-bridge` config reused verbatim for every per-offer search: `bridgeRoot`, `python`, `waitTimeoutSec`, `lockWaitMs`, `lockRetryMs`. |
| `devices` | `[]` | adb serials to screen in parallel, one worker per phone. Empty uses a single worker with no `--serial` (bridge.py's first online device). Duplicate or blank entries fail at load. |
| `qualifiedRechecks` | `1` | How many *other* phones must also find no match before an offer is recorded as `无同款`. Dewu's image search returns different results per phone and per search, so one empty-handed search is not proof. Capped at `devices.length - 1`; a single phone never rechecks. Any recheck that matches turns the offer into `有同款`; a recheck whose remaining phones were stopped records `筛选异常` so a re-run screens it again. |
| `judgeModel` | `deepseek-flash` | Vision model deciding same-product identity. |
| `judgeApiKeyEnv` | `DEEPSEEK_API_KEY` | Environment variable holding the judge API key; a run fails loud before its first search when it is unset. |
| `judgeBaseUrl` | `https://api.deepseek.com` | OpenAI-compatible judge base URL. |
| `judgeTimeoutMs` | `30000` | Budget for each judgement request attempt. |
| `judgeReasoningEffort` | (empty) | `reasoning_effort` sent to a thinking judge model; empty sends none. Unbounded thinking on doubao-seed took 100 s+ on some offers; `low` answers in seconds with the same verdicts. |
| `judgeAttempts` | `2` | Total judgement attempts per offer; a timeout, transport error, 429, or 5xx is retried. |
| `defaultLimit` | `3` | Offers screened per run when the call omits `limit`. |
| `searchGapMs` | `5000` | Base delay between two Dewu searches; the run jitters it by ±40%. |
| `catalogTimeoutMs` | `180000` | Whole-call budget for one `catalog.mjs` run. |
| `timeoutMs` | `200000` | Whole-call budget attached to `alibaba_catalog` as `ToolDefinition.timeoutMs`. |
| `reportRoot` | (the Host process working directory) | Directory holding the `dewu-sourcing/<slug>` report trees. |

```yaml
- id: tool-dewu-sourcing
  name: '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'
  config:
    aliBridgeRoot: !!js process.env.ALI_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\ali-bridge'
    cdpEndpoint: !!js process.env.ALI_BRIDGE_CDP || 'http://127.0.0.1:9222'
    judgeApiKeyEnv: DEEPSEEK_API_KEY
    dewu:
      bridgeRoot: !!js process.env.DEWU_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\dewu-bridge'
```

The product-pipeline overlay accepts a comma-separated \`DEWU_SERIALS\` list with one worker per phone and no fixed device limit. Set \`DEWU_QUALIFIED_RECHECKS\` to the number of other phones required to confirm a no-match verdict. The effective count cannot exceed the configured pool size minus one.

For bridge copies that still select page assets on 1688 or miss the Dewu 6.0.90 image-search entry, the [1688 detail patch](../../../examples/web-cordis/dewu-bridge-patches/1688-detail-original-image.patch) and [Dewu entrance patch](../../../examples/web-cordis/dewu-bridge-patches/dewu-6.0.90.patch) apply to the external \`catalog.mjs\` and \`bridge.py\`, respectively. Run \`git apply --check <patch>\` from the corresponding bridge directory before applying it. Point \`ALI_BRIDGE_ROOT\` and \`DEWU_BRIDGE_ROOT\` at the patched test copies. Use \`DEWU_JUDGE_API_KEY_ENV\` to name the existing credential variable for the selected judge endpoint.

-----

<a id="report-files"></a>
## Report files

One run writes `<reportRoot>\dewu-sourcing\<slug>\`. A single catalog preserves the URL-and-category slug; a mixed or product-only run derives a stable slug from the ordered normalized sources, so an identical rerun resumes the same report.

| File | Content |
|---|---|
| `report.csv` | UTF-8 with a BOM and CRLF rows so Excel opens it on a double-click. Columns: `序号,状态,offerId,标题,1688链接,主图文件,得物命中rank,得物命中标题,得物截图,备注`; status is `无同款` / `有同款` / `筛选异常`. |
| `qualified.txt` | One qualifying 1688 link per line, for select-all-and-copy. |
| `images\<offerId>.jpg` | The 1688 main image copied out of the catalog run. |
| `dewu\<offerId>-result.png` | The Dewu result screenshot copied out of the bridge run, for human review. |
| `state.json` | The source of truth: every concluded offer and its verdict. The two files above are rewritten from it after each offer, and a rerun skips every offer it lists with a verdict; a `failed` offer the listing returns again is re-screened and its row replaced. |

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`alibaba_catalog` and `dewu_sourcing_run` schemas](../../../docs/tool-catalog.md#deepseek-aidsh-experimental-tool-dewu-sourcing). Both descriptions carry the workflow rules the batch depends on: hand the category list to the user rather than guessing one, and acknowledge the job id without polling `job_output`.

#### Token effect

Fixed schema cost per request for both tools while they are registered and unscoped.

#### KV Cache effect

Prefix-stable while the schemas are unchanged. `defaultLimit` and `timeoutMs` appear in the rendered schema text, so changing either invalidates reuse from the first changed schema token.

### Tool result

#### What the model sees

`alibaba_catalog` in category mode returns the category rows as Chinese text ending in an explicit instruction to ask the user which category to screen; in offer mode it returns one numbered line per offer with its 1688 link. `dewu_sourcing_run` returns only the started job id and the instruction to wait for the completion notice. The finished batch reaches the model through `job_output` as one statistics line — qualified / matched / failed counts, how many offers were listed and skipped, and the absolute `report.csv` path — plus a second line naming the risk-control reason when the batch stopped early, then a **无同款清单**: up to ten qualified offers as markdown images (`![title](absolute-main-image-path)`) paired with `[title](1688-url)` links. Web chat shows those images as 160px-capped thumbnails that open a lightbox on click. The tool description tells the model to paste that gallery into the assistant reply rather than inventing a title-only table. Catalog failures (risk control with a screenshot, an unreachable browser, a missing judge key) surface as `Error: <message>` with `isError`, so the session model may explain and stop.

#### Token effect

Only the retained result or error adds tokens; resent until compaction. The full CSV never enters the context — the model sees the statistics line, the path, and at most ten qualified image+link pairs.

#### KV Cache effect

Append-only; results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One worker per phone** — an empty `devices` list is one serial worker on the first online phone. A non-empty list starts one worker per serial; each waits `searchGapMs` ±40% between its own searches. The same-product judgement runs in the background, so a phone starts its next search without waiting for the vision model. A no-match goes back to the front of the shared queue for a phone that has not searched it yet (`qualifiedRechecks`). Catalog pages are listed sequentially through one Chrome; direct product URLs use one `catalog.mjs offers` call with a JSON stdin body.
- **Dewu risk control stops that phone only** — a `2` exit or a `device_unavailable` exit 3 retires that worker and returns its in-flight offer to the remaining phones. There is no captcha handling. A 1688 catalog `2` still fails the whole run. A human clears the blocked phone and reruns the same command, which skips the offers already concluded.
- **Binary verdict, failures are not qualified** — the judge has no "unsure" bucket. A transport failure, an unparseable reply, or a missing Top5 crop records the offer as `失败`, so it never reaches `qualified.txt` on a doubt.
- **Heuristic page parsing** — `catalog.mjs` locates the catalog link, the category list, and the offer cards by text and URL patterns rather than pinned selectors, because 1688 redesigns often. A layout change surfaces as a `2` exit, not as silently wrong rows.
- **Deliberate sandbox bypass** — the report tree and both bridge trees are read and written through `node:fs/promises` because `ctx.fs` is confined to the tenant sandbox root; the bypass is limited to `reportRoot`, `aliBridgeRoot`, and the configured `dewu.bridgeRoot` run directories.
- **The adb daemon is warmed before every run, never owned by one** — each run calls the bridge package's `warmUpAdbServer` first, whatever `devices` holds. Concurrent workers would otherwise race to cold-start the daemon, and a single worker would cold-start it from inside its own bridge.py child, whose kill-on-close Job then owns a daemon meant to outlive every search and keeps that child's runner alive for as long as the daemon runs.
- **No UI panel** — progress is visible only through the job and the report files; a live sourcing panel stays deferred.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Both CLIs stay independent trees: this package only spawns them with `--json` and never parses their human output, and it reuses `runBridgeSearch`, `readManifest`, `parseBridgeJsonLine`, and `BridgeCliError` from `dsh-experimental-tool-dewu-bridge` instead of re-implementing the exit-code contract. `catalog.mjs offers --json --cdp <endpoint>` must accept `{ "urls": [...] }` on stdin and return the same `run_id` / `out_dir` / `catalog` fields as `list`. `bridge.py` must crop Top5 into `top5/rank<N>.jpg` and name those crops in the manifest, because the judgement compares images, not titles. Tests spawn JavaScript stubs for both CLIs and stub `fetch` for the judge endpoint, so the whole loop replays without a phone, a browser, or a key; end-to-end verification requires the deployment machine.

No runtime invariant companion is published; the tools' side effects — two external CLI subprocesses, the vision HTTP judgement, and report files under one run directory — are each owned by their own service or by the external tree, beyond the tool and job registries' own contracts.

</details>
