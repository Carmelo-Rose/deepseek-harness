---
description: "Ask for a reference cut in ordinary chat or modify one sentence of a previous cut. The tool creates tasks, starts calculations, publishes reviewed candidates and restores earlier versions."
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-script-cut

English | [中文](README.zh.md)

## Summary

Ask for a reference cut in ordinary chat or modify one sentence of a previous cut. The tool creates tasks, starts calculations, publishes reviewed candidates and restores earlier versions.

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

Mount the tool beside [script-cut](../script-cut/README.md) and background job controls. Use `create`, wait for its job, inspect timestamped images, then call `render`. Inspect both check images before `publish`, passing the returned `candidateVersion` as `version`. Existing cuts require `taskId`, `baseVersion` and `beatId` for rendering. `view` reads results, `restore` changes the current version, and `stop` cancels calculations.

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

The [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-script-cut) owns the schema and instructions. Results carry task ids, job handles, candidate directories and versions, or structured published review data.

#### Token effect

Context grows with script length, sentence count, review findings and requested changes.

#### KV Cache effect

Requests and results append to session history without replacing earlier messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tool requires a live owning agent. The model must support image input to select and review actions. Publication records the model’s visual findings; operators review the delivered cut with review voice and captions, keyword timing offsets and disclosed gaps.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
