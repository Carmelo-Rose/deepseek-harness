---
description: "Create local reference cuts from one video and script. Published cuts and source copies survive restarts. Python measures timing, renders clips and checks the result; the model selects actions from timestamped images."
kind: "package-reference"
---
# @deepseek-ai/dsh-script-cut

English | [中文](README.zh.md)

## Summary

Create local reference cuts from one video and script. Published cuts and source copies survive restarts. Python measures timing, renders clips and checks the result; the model selects actions from timestamped images.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the [local overlay](../../../apps/cli/config/examples/script-cut/cordis.patch.yml) through `dsh web --patch`. Set `SCRIPT_CUT_SOURCE_ROOT` to the input directory and install the Python [requirements](skill/requirements.txt), FFmpeg and FFprobe. Configure `rootDir` for persistent tasks and `sourceRoots` for imported files. `python`, `scriptsDir`, `timeoutMs`, `graceMs`, `outputBytes`, `maxSourceBytes`, `recentLimit` and `motionOnly` control execution. Each task permits one live calculation. A published version is retained when rendering, checking or publication fails. Restore moves the current pointer; version numbers continue increasing. Publication requires a sentence check image, plus a cut-point image when there is more than one sentence. Before rendering, `render_cut.py` aligns keywords that land more than 0.4 s from the voice by adjusting `src`, the neighbouring `extend` values and the resulting speed without cutting an action core, leaving the source or taking more of another sentence's material; it rewrites the candidate `edl.json` and records the changes as `align` in `selfcheck.json`. Offsets it cannot reach keep the limiting bound and split or alternative-segment options on their `sync` entry. A keyword timing that `selfcheck.json` marks `must` (picture and voice more than 0.7 s apart) blocks publication until the sentence is re-rendered or the review contains a `#N 不修：<reason>` line for it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host retains task data; tool results retain a reopenable task identifier. Selection and visual review follow the packaged skill, while Python performs calculations. The browser reads media and sentence data from persisted results.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Media](../README.md)
- [Tools](../../../docs/cookbook/adding-a-tool.md)
- [Testing](../../../docs/testing.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-skill`, `script_cut` and `job_output`, which expose progress, selected ranges, checks, gaps and published versions.

#### KV Cache effect

Task state does not replace the request prefix; the consuming tools append results through normal session history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This runtime requires a local subprocess provider and local files. Edge TTS requires network access. Recent sources can be reused across the local operator’s sessions; review and modification remain session-owned; interrupted calculations require a retry. A successful machine check does not replace visual review.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
