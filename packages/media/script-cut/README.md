---
description: "Create local reference cuts from one video and script. Published cuts and source copies survive restarts. Python measures timing, renders clips and checks the result; the model selects actions from timestamped images."
kind: "package-reference"
---
# @deepseek-ai/dsh-script-cut

English | [中文](README.zh.md)

## Summary

Create local reference cuts from one video and script, or remove long pauses and retakes from an original spoken take. Published cuts and source copies survive restarts. Python measures timing, renders clips and checks the result; the model reviews timestamped images.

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

The Web profile mounts this runtime. `SCRIPT_CUT_SOURCE_ROOT` optionally adds a source directory. Install the Python [requirements](skill/requirements.txt), FFmpeg and FFprobe. Configure `rootDir` for persistent tasks and `sourceRoots` for imported files. `python`, `scriptsDir`, `timeoutMs`, `graceMs`, `outputBytes`, `maxSourceBytes`, `recentLimit` and `motionOnly` control execution. Each task permits one live calculation. A published version is retained when rendering, checking or publication fails. Restore moves the current pointer; version numbers continue increasing. In pick mode, publication requires a sentence check image, plus a cut-point image when there is more than one sentence. Before rendering a pick cut, `render_cut.py` aligns keywords that land more than 0.4 s from the voice by adjusting `src`, the neighbouring `extend` values and the resulting speed without cutting an action core, leaving the source or taking more of another sentence's material; it rewrites the candidate `edl.json` and records the changes as `align` in `selfcheck.json`. Offsets it cannot reach keep the limiting bound and split or alternative-segment options on their `sync` entry. A keyword timing that `selfcheck.json` marks `must` (picture and voice more than 0.7 s apart) blocks publication until the sentence is re-rendered or the review contains a `#N 不修：<reason>` line for it.

New tasks default to `mode: 'pick'`, which requires a script and starts indexing and timing. `mode: 'trim'` imports a source without a script or preparation job; `probe` reports speech and a `pick`, `trim` or `ask` recommendation. `trim` creates an immutable candidate whose same-version variants retain the source audio and record kept and removed intervals. The [tool package](../tool-script-cut/README.md) owns model-facing actions and visual review instructions.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host retains task data; tool results retain a reopenable task identifier. Selection and visual review follow the packaged skill, while Python performs calculations. The browser reads media and sentence data from persisted results.

Task media responses use private ETag revalidation after task access is checked. Video requests support byte ranges; a weak validator in `If-Range` causes a full response.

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

- This runtime requires a local subprocess provider, local files, FFmpeg and FFprobe. Pick mode uses Edge TTS and requires network access. Speech transcription uses Windows System.Speech; when speech is detected without a transcript, `probe` recommends asking the user. Recent sources can be reused across the local operator’s sessions; review and modification remain session-owned; interrupted calculations require a retry. A successful machine check does not replace visual review.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
