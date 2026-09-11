# Agent Note: Image2 供应商/项目错误分类与 flare/sunburst 降级重试

Status: implemented

[English](2026-09-11-image2-error-classification-and-downgrade.md) | 中文

## 问题

Image2 或 `generate_image` 失败槽位过去只显示一句裸字符串（`图片生成服务返回 HTTP 400`），完全看不出这是 MONO_IMAGE 供应商拒绝了请求，还是这个代码库自己的配置/代码/I-O 出了问题。`gpt-image-2.5-flare` 和 `gpt-image-2.5-sunburst` 是最容易被直接拒绝的两个厂商模型（实测：HTTP 400 加 `{"error": "Your request has been blocked for safety reasons."}`），而一批用这两个模型跑出来的失败没有任何原地恢复手段——现成的只有"用同一个模型重试这张"按钮，只会复现同样的拒绝。已完成的图块也一直只在 hover 时显示像素尺寸，看不出这张图是哪个模型、哪个清晰度生成的——一旦某个槽位能用跟整批不同的模型重跑，这个缺口就变得要紧了。

## 决定

**内核（`packages/media/image-generation`）。** `ImageGenerationSlot` 新增 `errorSource?: 'vendor' | 'local'` 和 `errorDetail?: string`。新增一个 `VendorFailure` 错误类（消息加可选的供应商原始 `detail`），在 `runSingleGeneration`/`pollResult` 里每一个可归咎于供应商的地方抛出：生成/轮询端点返回非 2xx（用一个小关键词表分类——供应商原文里出现 `safety`/`blocked`/`polic` 就给"内容被供应商安全策略拦截，请调整描述后重试"，否则给通用的 HTTP 状态一句话）、端点连不上、整批与轮询两处超时。`extractVendorErrorMessage` 读供应商自己的 `error`/`message`/`error.message` 字段，写法照抄已有的 `extractImageUrl`/`extractTaskId` 读成功响应的方式。其余情况——落盘/下载失败、捕获到的不是 `VendorFailure` 的错误——默认分类为 `local`（不确定就当自己的问题，不甩锅供应商）。

**image2-mode。** `Image2JobSlot` 镜像这两个内核字段，再加一个新的 `model?: Image2ModelSelection`——只在这个槽位的图片或失败来自跟本任务 `snapshot.model` 不同的模型时才有值，也就是降级重试之后。`Image2RetrySlotRequest` 新增可选的 `model` 覆盖，校验规则跟 `generate` 已有的 `isImage2ModelSelection` 检查一样；不传就照旧重放本任务原来的模型。`mergeSlot` 不再用刚重跑那次的值覆盖整份快照顶层的 `model`/`imageSize`（这在以前是无操作，因为每次重试都用同一个模型）——现在任务本身的身份保持不动，只有在传了覆盖时，才把这次重跑实际用的 selection 打到被重试的那个槽位上。`spec.ts` 的 `slotSchema` 新增这三个全可选字段（把 `modelSelectionSchema` 挪到 `slotSchema` 前面以便引用）；domain 版本仍停在 `version: 2`，跟之前 `background`/`effort` 两个轴加宽时是同一个先例。不需要动 `SESSION_FORMAT_VERSION`：`image2/job-*` 事件本来就是可忽略、只做加法的载荷。

**`generate_image` 工具。** `FailedSlot` 镜像 `errorSource`/`errorDetail`（只是内核透传——这个工具没有模型选择器，不支持降级），让共享的 `ImageGallery` 失败渲染在两个入口上保持一致。

**客户端（`ui-image2`）。** `FailureExtras` 在原有错误行旁渲染一个走 locale 的来源标签（`failure.source.vendor` / `failure.source.local`）；有 `errorDetail` 时再加一个 `failure.detail.show`/`hide` 展开按钮，把供应商原始文本原样放进 `<pre>`——归纳好的摘要行是罐头中文，但供应商自己的措辞不做任何翻译或丢弃。`Image2SlotGallery` 新增 `jobModel` prop（从 `image2-job` Conversation Node 的 `model` 字段接进来——`Image2JobEventData` 早就带着这个字段，只是 Node 一直没读），给每个成功图块标上 `{model} · {quality}`（`slot.model ?? jobModel`，所以降级出来的图块显示的是它自己的模型）。当 `jobModel.model` 是 `gpt-image-2.5-flare` 或 `gpt-image-2.5-sunburst` 且至少有一个槽位失败时，`DowngradeBanner` 通过 `Menu` 提供 `gpt-image-2` 和 `gpt-image-2.5`（都用现成的 `image2SelectModel` helper 解析到各自的标准档）；选一个就对当前所有失败的 index 各调用一次已经支持模型参数的 `retrySlot`。触发阈值是"该批次用了不稳定模型且有失败"，不是失败比例——这两个模型本来就不稳定，恢复入口应该在第一次出问题时就出现，而不是等失败过半。

## 备选方案

**自动挑一个兜底模型，不给用户选。** 否决：`gpt-image-2` 和 `gpt-image-2.5` 两个候选渲染出来观感明显不同，最先选了 flare/sunburst 的人最清楚自己想换回哪种取舍。

**把供应商原始拒绝文本翻译成中文，而不是原样展示。** 否决：罐头翻译恰恰会丢掉排查问题时最需要的细节（供应商自己的原话）；归纳好的一句话已经覆盖常见情况，原文只是多点一下才能看到。

**降级重试开一张新的任务卡，而不是原地重跑。** 否决：现成的单槽位 `retrySlot`/`mergeSlot` 机制本来就是为了让重跑补齐自己网格里的洞、而不是另开一张卡；降级重试只是同一套机制多带一个可选字段，不是新机制。

**让重试的槽位覆盖整份快照顶层的 `model`/`imageSize`。** 否决（这正是改动前的代码行为，之前无害是因为每次重试都用同一个模型）：一旦重试能换模型，这种覆盖会把批次里其他所有槽位都错误地标成用了降级模型。现在任务自己的 `model`/`imageSize` 保持固定代表批次身份，只有真正跑在覆盖模型上的那个图块才带自己的 `model`。

## 后果

`ImageGenerationSlot`、`Image2JobSlot`、`FailedSlot` 各自多了两到三个永远可选的字段；不认识它们的既有读取方照常工作，`image2_history` domain schema 加宽也不用动版本号。`Image2RetrySlotRequest` 多一个可选字段，校验规则跟 `generate` 已有的响亮失败一致。降级入口只在 Image2 有——`generate_image` 没有模型选择器可降级。降级重试之后，一个任务的槽位可能跨两个模型，这是一种新的（但很窄的）状态：任务级的 `model`/`imageSize` 代表这批的原始模型，具体哪张图是谁生成的，以每个槽位自己的 `model` 为准。

## 测试

`packages/media/image-generation/tests/image-generation.spec.ts` 固定供应商/本地分类（安全关键词报错体、无关键词的通用供应商拒绝体、非 JSON 的 HTTP 错误、连不上的端点、落盘失败）。`packages/media/image2-mode/tests/image2-mode.spec.ts` 固定降级重试打到具体槽位上的 `model` 标签、任务级 `model`/`imageSize` 在重试前后保持不变、以及非法模型/清晰度路线的覆盖校验会响亮失败。`packages/media/tool-generate-image/tests/tool-generate-image.spec.ts` 固定 `errorSource`/`errorDetail` 的透传。`packages/client/ui-image2/tests/generate-image-row.client.spec.tsx` 固定来源标签与可展开详情；`packages/client/ui-image2/tests/composer.client.spec.tsx` 固定降级横幅的出现（以及稳定模型下不出现）、它为每个失败 index 各发出一次 `retrySlot`、composer 的 `retrySlot` face 会转发覆盖参数，以及图块上的模型徽标。

## 相关

- [生成图片与 Image2 模式](2026-08-21-generate-image-and-image2-mode.zh.md)——拥有内核/image2-mode/工具三包拆分，以及本改动补充细节的 `failedSlots` 成功态取值设计。
- [给 Image2 加 gpt-image-2.5 家族](2026-09-09-image2-add-gpt-2-5-models.zh.md)——拥有本改动读取的五模型路由表与按模型能力（`IMAGE2_MODEL_CAPABILITIES`、flare/sunburst 仅高清路由）。
- [Image2 模型内 effort 浮层与 8 路变体](2026-09-11-image2-effort-flyout-and-variants-8.zh.md)——拥有 `image2SelectModel` 与按模型 `Menu` 模式，本改动的降级选择器复用了它们。
