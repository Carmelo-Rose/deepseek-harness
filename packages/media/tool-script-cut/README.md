---
description: "Ask for a reference cut in ordinary chat or modify one sentence of a previous cut. The tool creates tasks, starts calculations, publishes reviewed candidates and restores earlier versions."
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-script-cut

English | [中文](README.zh.md)

## Summary

Use one source video to select actions against a script or remove pauses and retakes from spoken footage. Review candidates and publish versioned results in DSH; trim variants share one version and retain the original audio.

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

Mount the tool beside [script-cut](../script-cut/README.md) and background job controls. `create` defaults to `mode: 'pick'`, requires a script and starts indexing and timing; after its job completes, `probe` reports speech, optional rough transcription, script overlap and a `pick`, `trim` or `ask` recommendation. Ask the user when speech has no transcript or does not match the script. When the user explicitly requests pause trimming and says to skip the spoken copy, `create(mode: 'trim')` accepts no script and skips preparation. Call `trim` with `baseVersion` and optional retake, keep/drop interval, silence threshold or pause duration settings. The default retake result keeps the later take and places a first-take alternative in the same version. After the job completes, `inspect` returns `segmentsJson` and each cut-point image; use `read_image` on every image before publishing visual findings with `publish`. `keep` and `drop` require comma-separated, nonnegative source intervals whose end exceeds their start. `noiseDb` must be finite and at most 0; `pauseSeconds` must be finite and greater than 0. For pick mode, inspect timestamped source images and use `render`; review every returned check image before `publish`. Existing pick cuts require `taskId`, `baseVersion` and `beatId` for rendering. `view` reads results, `restore` changes the current version, and `stop` cancels calculations. The user-facing completion reply is one or two sentences naming that the cut is ready and the source-to-cut duration; intervals stay in the publish review. The conversation plays the later-take result.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

The `script_cut` tool is available only while the `scriptCut` service is available; its absence does not prevent a preset from starting.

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

### Request and result context

#### What the model sees

The [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-script-cut) owns the schema and instructions. Probe results carry speech intervals, optional transcript and overlap, and the workflow recommendation. Trim results carry a job handle or published variant metadata, retained intervals, removed intervals and reasons, cut-point image paths and download routes. Pick results carry task ids, candidate directories, EDL and review data.

#### Token effect

Context grows with script length, probe speech and transcript data, trim interval counts, review findings and requested changes.

#### KV Cache effect

Requests and results append to session history without replacing earlier messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tool requires a live owning agent. Pick mode requires image input for action selection and visual review; trim mode requires image input to inspect every cut-point sheet before publication. Windows uses System.Speech for rough transcription; other platforms report no transcript, so speech with unavailable transcription recommends asking the user. Pick output includes a separate review voice and captions; trim output keeps original audio and has no sentence-level edits or keyword-sync checks.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
