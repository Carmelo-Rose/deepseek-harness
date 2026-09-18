# ui-image2 QA 验收单：出图 → 挑图 → 批量/续作

范围：`packages/client/ui-image2`（及该路径直接依赖的 Host/`generate_image` 结果展示）。
基线分支：`feat/video-to-prompt`。本文件只做验收与缺口记录，不改生产网关。

判定只用 **过 / 挂**。没有「挺好」「基本可用」之类模糊结论。

## 产品路径定义

| 步骤 | 用户可见动作 | 实现入口 |
|---|---|---|
| 出图 | 在 Image2 模式发送提示词，或会话中出现已结算的 `generate_image` 结果卡 | `remote.image2.generate` → `image2-job` 节点；或 `GenerateImageRow` 工具卡 |
| 挑图 | 勾选一张或多张已落盘图块 | `gallery-selection` 全局选择表 + 图块 checkbox |
| 批量/续作 | 「用已选继续创作」或单图「作为参考图继续生成」→ 参考图进 composer 且回到 Image2 焦点 | `continueGallerySelection` / `useAsReference` → `attachImages` + `focusImage2` |

整批「重新生成」与单槽「重新生成这张」属于出图后的再跑，列入本路径附属验收，但不替代「挑图 → 续作」。

---

## 验收准则（过 / 挂）

### A. Image2 job 卡（模式内出图）

| ID | 准则 | 过 | 挂 |
|---|---|---|---|
| A1 | 发送后出现 `image2-job` 卡，批次标题取提示词首行 | 有卡且标题正确 | 无卡、标题空/错、卡不更新 |
| A2 | 已落盘图块可勾选；勾选后出现唯一选择条，文案含「已选 N 张」 | 选择条唯一且计数正确 | 无数选择条、计数错、无法勾选 |
| A3 | 选择 ≥1 张后，选择条提供「用已选继续创作」；点击后所选图进入 composer 参考图，且 Image2 持有输入焦点 | 参考图到位且焦点在 Image2 | 无按钮、按钮无效、未附参考图、焦点不在 Image2 |
| A4 | 单图 FAB「作为参考图继续生成」对该图完成与 A3 相同的交接 | 单图交接成功 | 无 FAB 或交接失败 |
| A5 | 已结束任务提供整批「重新生成」；已落盘槽提供「重新生成这张」；二者分别调用 `regenerate` / `retrySlot` | 按钮存在且打到对应 Remote | 缺按钮或打错 verb |
| A6 | 进行中任务不提供「停止」（厂商已开跑的请求软停无效） | 无停止按钮 | 出现只能装样子的停止 |

**本轮代码审查 + 既有测试结果：A1–A6 → 过**  
钉住证据：`packages/client/ui-image2/tests/composer.client.spec.tsx`（含「selects tiles and downloads or continues with the selection」「hands one committed result…」等）。

### B. `generate_image` 工具卡（模型/工具路径出图）

| ID | 准则 | 过 | 挂 |
|---|---|---|---|
| B1 | 已结算且 meta 合法时渲染可勾选画廊 | 有图块与 checkbox | 无画廊或不可选 |
| B2 | 勾选后选择条提供「用已选继续创作」，行为同 A3 | 同 A3 | **选择条可下载但无续作，或续作无效** |
| B3 | 单图提供「作为参考图继续生成」FAB，行为同 A4 | 同 A4 | **无续作 FAB** |
| B4 | `argsRaw` 为 `{}` 或缺少非空 `prompt` 时，行标题不得把原始 `{}` 当作用户可读提示词展示 | 回退到本地化空标题（如「生成图片」） | 标题直接显示 `{}` 或空 JSON |

**本轮结果：B1 → 过；B2、B3、B4 → 挂**  
根因见下方缺口清单 G1、G2。复现：`pnpm exec vitest run packages/client/ui-image2/tests/qa-repro/generate-pick-continue.hang.client.spec.tsx`。

### C. 反推 → 出图交接（路径上游）

| ID | 准则 | 过 | 挂 |
|---|---|---|---|
| C1 | `image_to_prompt` 成功后行尾有「用它生图」：写入草稿并 `setFocus` Image2，**不**附原图 | 草稿+焦点正确且无原图附件 | 无按钮、未开模式、误附原图 |
| C2 | `image_to_prompt` 空参 `{}`：无会话图时失败且不发起厂商请求；有会话图时走附件 | 失败文案清晰或成功反推 | 静默成功/空响应/乱路由 |

**本轮结果：C1 → 过**（`Image2UsePrompt` + `composer.client.spec`）；**C2 → 过**（`packages/media/tool-image-to-prompt/tests/tool-image-to-prompt.spec.ts`，非 ui-image2 缺陷）。

### D. 已排除的假设（本路径不记挂）

| 假设 | 核查 | 结论 |
|---|---|---|
| 空 `{}` 导致 image/video 反推「卡死」 | 工具层对空参 fail-loud；有会话图则读附件 | **不成立**（已有单测） |
| modality 错路由：video 反推应进 Image2 | `tool.call.videoPrompt.actions` 预留给未来视频生成；Image2 只填 `imagePrompt.actions` | **非本路径缺陷**；若产品要「视频反推 → 用它生图」需另开需求 |
| 生产网关 / `:9090` | 本 QA 不触碰 | 范围外 |

---

## 缺口清单（相对当前实现）

### G1 — `generate_image` 工具卡：挑图后无法批量续作（挂 · B2）

- **断点**：`GenerateImageRow` → `ImageGallery(..., loadImage)`，未注入 `onUseAsReference`。
- **实现**：`ImageGallery` 调用 `useGallerySelectionHost(ownerId, localSelected, false, undefined, t)`——`canContinue` 恒为 `false`。
- **用户可见**：可选图、可选后下载；选择条**没有**「用已选继续创作」。
- **对比**：`Image2SlotGallery`（job/split）传入 `true` + `continueWith`，同套 UI 在 job 卡上可用。
- **复现测试**：`qa-repro/generate-pick-continue.hang.client.spec.tsx` → `G1`（`it.fails`，缺陷未修时该用例计为预期失败通过；修好后会反过来报错，须去掉 `.fails`）。

### G2 — `generate_image` 工具卡：无单图续作 FAB（挂 · B3）

- **断点**：同上，`GalleryImage` 未收到 `onUseAsReference`，`canIterate` 为假，纸夹 FAB 不渲染。
- **复现测试**：同文件 `G2`。

### G3 — 空 `argsRaw` / `{}` 时标题污染（挂 · B4）

- **断点**：`promptText`：JSON 可解析但无非空 `prompt` 时回退整段 `argsRaw`，故 `"{}"` 成为标题。
- **复现测试**：同文件 `G3`。

### G4 — 跨卡选择语义陷阱（记录 · 未单独挂产品准则）

- 若会话里**同时**存在可续作的 job 卡与仅可选的工具卡：全局 `gallerySelectionCanContinue` 只要任一 owner 可续作就显示按钮，续作会把**全部**已选图（含工具卡上的）交给第一个可续作 owner。
- 仅有工具卡、无 job/split 时：续作彻底不可用（G1）。
- 未单独立项为挂，但修 G1 时应统一工具卡与 job 卡的续作注入，避免半开半关。

---

## 复现命令（窄范围）

```sh
# 静态探针：挂点仍在源码中则 exit 0；修复后源码不再匹配则 exit 1（须同步改探针）
node packages/client/ui-image2/tests/qa-repro/probe-hangs.mjs

# 组件级挂起复现（it.fails；缺陷未修时计为预期失败）
bash packages/client/ui-image2/tests/qa-repro/run-hang-repro.sh

# 对照：job 卡路径已过用例（摘自既有套件，勿当全仓门禁）
node node_modules/vitest/vitest.mjs run packages/client/ui-image2/tests/composer.client.spec.tsx -t "selects tiles and downloads or continues"
node node_modules/vitest/vitest.mjs run packages/client/ui-image2/tests/composer.client.spec.tsx -t "hands one committed result"
node node_modules/vitest/vitest.mjs run packages/client/ui-image2/tests/composer.client.spec.tsx -t "writes the prompt into the composer"
```

手工（Web，不经网关改造）：

1. Image2 出图 → 勾选 ≥2 张 → 「用已选继续创作」→ 参考图进栏且模式仍开 → **过（A3）**。
2. 让模型调用 `generate_image`（或回放含该工具结果的会话）→ 勾选结果 → 选择条应有「用已选继续创作」→ **当前挂（B2/G1）**。
3. 同卡悬停图块 → 应有「作为参考图继续生成」→ **当前挂（B3/G2）**。

---

## 本轮过/挂汇总

| 区域 | 结果 |
|---|---|
| Image2 job：出图 → 挑图 → 批量/单图续作、整批/单槽再跑 | **过**（既有测试覆盖） |
| `image_to_prompt` → 「用它生图」 | **过** |
| 空 `{}` 反推工具参数 / modality 错路由进 Image2 | **不成立或范围外** |
| `generate_image` 工具卡：挑图 → 批量续作 | **挂（G1）** |
| `generate_image` 工具卡：单图续作 FAB | **挂（G2）** |
| `generate_image` 空/`{}` 参数标题 | **挂（G3）** |

修复方向（供后续 PR，本 QA 分支不改产品行为）：给工具卡画廊接入与 job 卡对称的 `useAsReference`（attach + `focusImage2`）；`promptText` 在无有效 prompt 时回退 locale 标题而非原始 JSON。
