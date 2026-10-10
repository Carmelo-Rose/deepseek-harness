---
description: "Trim spoken pauses from a video and receive the published, playable result in chat. Open review details when needed; existing script-selected cuts retain sentence review and version controls."
kind: "package-reference"
---
# @deepseek-ai/dsh-ui-script-cut

English | [中文](README.zh.md)

## Summary

Start spoken-pause trimming from the composer with one video and no script, then get the published original-audio cut in chat with playback and download. Review details keep retake variants, cut-point images and history available. The package also reviews existing script-selected cuts and supports their existing changes, restoration and downloads.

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

Mount the UI with the [script-cut overlay](../../../apps/cli/config/examples/script-cut/cordis.patch.yml). The **Trim spoken pauses** composer chip writes a request for the packaged pause-trim workflow, opens the attachment picker for one video, and focuses the input; no script is needed. Sending the request starts the workflow. Exiting the chip reclaims an untouched draft and attachments this chip picked. After publication, the closing reply shows the main original-audio video with playback and download; a processing or failure status remains visible while no unpublished candidate is presented as complete. The review link opens the details without expanding tool calls. Details retain prior versions, restoration, retake variants, cut-point images and cut intervals. Sentence review for existing pick tasks keeps its common changes, candidate replacement and version controls. Pick mode still plays the delivered cut beside the source with switchable review voice and captions, keyword timing offsets and review notes. Manual interval changes go through chat with new `keep` or `drop` values; the panel does not edit intervals. The captioned pick preview remains a download.

Set `pollIntervalMs` to change the task refresh cadence; its default is 2000 milliseconds.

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

### Request and result context

#### What the model sees

After the operator sends the chip draft with one video attachment, the model receives an explicit trim-only request and the attached video; no script is included. It invokes the packaged pause-trim workflow and reviews its cut-point images before publishing. The request does not ask the model to match script words to visual actions. Existing pick-task sentence changes include task, base version, sentence and requested action; trim corrections include source intervals in `keep` or `drop`. Restore and stop requests include their task identifiers. Player selection and comparison do not reach the model.

##### English modification message

```markdown
Modify script cut: taskId={id}, baseVersion={version}, beatId={beat}. Request: {request}. Change only this sentence, rerun checks and visually review before publishing.
```

##### Chinese modification message

```markdown
修改文案剪辑：taskId={id}，baseVersion={version}，beatId={beat}。要求：{request}。只改这句，重新自检并看图复核后发布新版。
```

#### Token effect

Context grows with script length, sentence count, review findings and requested changes.

#### KV Cache effect

Requests and results append to session history without replacing earlier messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Review queries require the Host task runtime and authenticated Connection route. Uploaded intake accepts one attachment; unsupported videos are rejected by the Host. Trim review has no sentence-level editing or in-panel interval editor; users request interval changes in chat. Current video stays visible while a new candidate is built.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
