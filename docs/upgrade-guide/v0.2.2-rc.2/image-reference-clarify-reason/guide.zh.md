---
kind: upgrade-guide
description: "imageReferenceClarifyText 和 clarify 结果现在必须带原因，Image2 按原因显示不同的句子。"
---

# 澄清结果必须带原因

[English](guide.md) | 中文

## 变更

已发布子路径 `@deepseek-ai/dsh-image-generation/reference-dispatch` 的调用方，在构造 `clarify` 结果或调用 `imageReferenceClarifyText` 时必须传入原因。`ImageReferenceDispatch` 原先包含 `{ kind: 'clarify' }`。这一支现在是 `{ kind: 'clarify', reason: ImageReferenceClarifyReason }`。`ImageReferenceClarifyReason` 为 `'conflict' | 'reference-models'`。`imageReferenceClarifyText(audience)` 现在是 `imageReferenceClarifyText(audience, reason)`。

`conflict` 表示提示词本身有两种读法。Image2 对这个原因仍显示 `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE`。这句话不再说不同原图被分配了不同分工，也不再以「每张图各出一张，或多张图一起参考」结尾。它现在要求只保留一种读法：每张图各自修改时只写修改要求；多张图一起参考时，用「图1」和「图2」写明每张图的用途，或写上「一起参考」。`reference-models` 表示普通的逐张修改又同时要求参考模型。Image2 显示新的 `IMAGE_REFERENCE_MODELS_USER_MESSAGE`，点名「同时出参考」开关，并给出上述两种改法。`'model'` 受众在两种原因下仍得到 `IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE`。`joint` 和 `each` 结果对象仍然只有 `kind`，没有新增字段。哪些提示词返回哪一种，这一版有变化。

## 迁移

1. 把 `{ kind: 'clarify' }` 改成 `{ kind: 'clarify', reason: 'conflict' }` 或 `{ kind: 'clarify', reason: 'reference-models' }`。`reason` 取自 `resolveImageReferenceDispatch`，不要自行指定：只有 `includeReferenceModels` 为 true 且提示词是普通逐张修改时，才返回 `reference-models`。
2. 把同一个 `reason` 作为 `imageReferenceClarifyText` 的第二个参数。`'model'` 受众仍得到 `IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE`。`'user'` 受众在 `conflict` 时得到 `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE`，在 `reference-models` 时得到 `IMAGE_REFERENCE_MODELS_USER_MESSAGE`。
3. 用这些常量替换任何复制出去的用户文案。先前的 `IMAGE_REFERENCE_CLARIFY_USER_MESSAGE` 是「这几张图的用法还不明确：只说了出多个版本，或同时要求逐张修改和合成、分工、额外版本，或给不同的原图分配了不同分工。请改成只保留一种：每张图各出一张，或多张图一起参考。」确认调用方在新参数下能通过类型检查，`conflict` 显示一起参考那句，`reference-models` 显示开关那句。
