---
kind: upgrade-guide
description: "imageReferenceClarifyText and a clarify dispatch now require a reason, and Image2 shows a different sentence for each reason."
---

# Clarify results require a reason

English | [中文](guide.zh.md)

## Change

Callers of the published subpath `@deepseek-ai/dsh-image-generation/reference-dispatch` who construct a `clarify` result, or who call `imageReferenceClarifyText`, must pass a reason. `ImageReferenceDispatch` used to include `{ kind: 'clarify' }`. That alternative is now `{ kind: 'clarify', reason: ImageReferenceClarifyReason }`. `ImageReferenceClarifyReason` is `'conflict' | 'reference-models'`. `imageReferenceClarifyText(audience)` is now `imageReferenceClarifyText(audience, reason)`.

`conflict` means the prompt itself reads two ways. Image2 still shows `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE` for that reason. The sentence no longer says that different source images were given different jobs, and it no longer ends with 「每张图各出一张，或多张图一起参考」. It now tells the user to keep one reading: write only the edit when each image should change on its own, or name each picture with 「图1」 and 「图2」, or write 「一起参考」, when the images are one shared reference. `reference-models` means an ordinary edit of every image was combined with reference-model runs. Image2 shows the new `IMAGE_REFERENCE_MODELS_USER_MESSAGE`, which names the 「同时出参考」 switch and gives those two rewrites. A `'model'` audience still receives `IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE` for both reasons. `joint` and `each` result objects still contain only `kind` and gained no field. Which prompts return them did change in this release.

## Migration

1. Replace `{ kind: 'clarify' }` with `{ kind: 'clarify', reason: 'conflict' }` or `{ kind: 'clarify', reason: 'reference-models' }`. Take `reason` from `resolveImageReferenceDispatch`. Do not invent it: `reference-models` is returned only when `includeReferenceModels` is true and the prompt is an ordinary per-image edit.
2. Pass that same `reason` as the second argument of `imageReferenceClarifyText`. A `'model'` audience still receives `IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE`. A `'user'` audience receives `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE` for `conflict` and `IMAGE_REFERENCE_MODELS_USER_MESSAGE` for `reference-models`.
3. Replace any copied user sentence with those constants. The previous `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE` was 「这几张图的用法还不明确：只说了出多个版本，或同时要求逐张修改和合成、分工、额外版本，或给不同的原图分配了不同分工。请改成只保留一种：每张图各出一张，或多张图一起参考。」 Confirm the caller typechecks with the new arguments, a `conflict` result shows the shared-reference sentence, and a `reference-models` result shows the switch sentence.
