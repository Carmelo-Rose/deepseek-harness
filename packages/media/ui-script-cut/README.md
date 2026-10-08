---
description: "Choose a video, enter a script and review the resulting cut inside DSH. Play the delivered cut with switchable review voice and captions beside the source, see keyword timing offsets and review notes, request a sentence change, view or restore prior versions and download the reference cut."
kind: "package-reference"
---
# @deepseek-ai/dsh-ui-script-cut

English | [中文](README.zh.md)

## Summary

Choose a video, enter a script and review the resulting cut inside DSH. Play the delivered cut with switchable review voice and captions beside the source, see keyword timing offsets and review notes, request a sentence change, view or restore prior versions and download the reference cut.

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

Mount the UI with the [script-cut overlay](../../../apps/cli/config/examples/script-cut/cordis.patch.yml). The composer chip opens a dialog for one video or recent source and a script. Recent sources show their creation time and owning session; only the owning session can reopen a source's review. A Turn that handled a task ends with an **Open review** button under its closing reply, so the review reopens without expanding the Turn's tool calls. **Fill composer** creates an editable request and retains its video attachment; sending starts the cut. Sentence review offers common changes and candidate replacement, with optional additional text. These also fill the composer, including task, base version and sentence. Existing composer content or a submission in progress prevents filling and retains the form. Viewing an older version is read-only; restore, stop and retry send ordinary messages. The left player plays the delivered reference cut; the review voice follows its clock and captions follow each sentence’s voice interval, and both switch off independently. Sentences list keyword timing offsets from the checks, marking those that block publication, and the selected version shows the model’s review notes. The captioned preview remains a download.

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

After the operator sends the filled draft, the model receives the script, optional role facts, requirements and selected source in a user message. Sentence changes include task, base version, sentence and requested action. Restore and stop requests include their task identifiers. Player selection and comparison do not reach the model.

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

- Review queries require the Host task runtime and authenticated Connection route. Uploaded intake accepts one attachment; unsupported videos are rejected by the Host. Current video stays visible while a new candidate is built.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
