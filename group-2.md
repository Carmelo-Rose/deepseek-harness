# G2 生图结果与失败提示

建议档位：**high**。「租户生图无任务卡」要同时改后端和前端：后端 `image2-mode` 在建任务卡之前失败时要落一条持久记录并打日志，前端要把错误从 3 秒 Toast 改成会话里的持久报错。这会碰到会话事件和持久化格式，要按 `AGENTS.md` 的持久化规则处理。

## 对应卡

1. [UX-P1] 租户生图提交后无任务卡、无进度、无报错，失败完全无提示：https://app.notion.com/p/4184b730c82381d59f2dd46527996142
2. DSH UX 走查 P2 体验细节汇总（19 条）中的 P2-06、P2-07：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 每张卡要改成什么

### 租户生图失败无提示
- 你要做：「生图请求失败或超时时给出中文提示和重试入口；链路根因由运维查」。
- 运维已查明根因（卡上 2026-11-14 05:42 的记录）：29090 当时没配生图接口地址，后端在建任务卡之前就抛错，请求没到供应商，也没扣费。错误只通过 RPC 回成 `gateway/internal`，前端只弹约 3 秒的 Toast，会话里不留记录，没有任务卡，后端也不打日志。卡上的建议是：缺凭证或缺配置时，在会话里留一条持久的中文报错，同时后端打日志。
- 验收：
  - 生图请求在建卡前失败（缺 baseUrl 或 apiKey、模型不可用、账号无权限）时，会话里出现一条持久的中文失败卡，刷新后还在。失败卡写明「没有扣费」，并给「重试」入口。
  - 超时也有同样的失败卡。
  - 后端对这类失败打一条结构化日志，包含会话 ID 和错误类别，不含密钥。
  - 文案不露英文原文和内部错误码。
- **配置本身不在本 PR 范围**：29090 的接口地址由运维配置，本 PR 不改任何部署配置。
- 线索：`packages/media/image2-mode/src/index.ts`（`@Remote('generate')` 约在第 874 行，`generateJob` / `onStart` 前的失败路径，第 345 行一带的 `no image model available`）；`packages/media/image-generation/src/index.ts`（`baseUrl` / `apiKey` 配置）；前端 `packages/client/ui-image2/src/client/composer.ts` 的提交与 `notify` 路径（约第 544、570、609 行），以及任务卡 `Image2JobNode.*`、`GenerateImageRow.*`。
- 注意：#279 也改了 `ui-image2/src/client/composer.ts`，只动失败路径，不动发送前置条件和模板相关逻辑。

### P2-06 生图历史里的提示词是整段内部规则
- 建议：历史里显示「模板名 + 用户补充的那句话」，完整提示词折叠到「查看完整提示词」；图片替代文字用「模板名或提示词前 20 字 + 序号」，不用文件哈希名。
- 验收：模板生成的记录默认只显示模板名和用户那句话，完整提示词默认折叠；会话里生成图的 `alt` 不再是 `387764b7….png` 这类哈希名。
- 线索：`packages/client/ui-image2/src/client/Image2History.*`、`GenerateImageRow.*`。

### P2-07 结果图操作只有图标、只在悬停时出现
- 建议：结果图下方常驻「下载 / 再来一张」两个带字按钮；原图预览弹窗加下载。
- 验收：不悬停也能看到带文字的「下载」「再来一张」；触屏设备（`pointer: coarse`）同样可用；原图预览弹窗里有「下载」。其他图标操作（拆分分镜等）保留，但要有可见的 tooltip 或无障碍名称。
- 线索：`GenerateImageRow.tsx` / `GenerateImageRow.module.css`（大量 `@media (hover: hover)`）、原图预览组件。

## 涉及文件（预计）

- `packages/media/image2-mode/src/index.ts`，可能还有 `types.ts`。**不要动**标题前缀 `IMAGE2_TITLE_PREFIX` 和会话命名相关代码，那部分属于 G7 的 P1-05。
- `packages/client/ui-image2/src/client/composer.ts`（只动失败路径）、`GenerateImageRow.*`、`Image2History.*`、`Image2JobNode.*`、`locales.ts`
- 对应 tests（只新增或修改，不运行）

## 测试设计

- `image2-mode` 单测：配置缺失时 `generate` 返回或记录可持久的失败记录，并调用日志。
- `ui-image2` 客户端单测：失败记录渲染成中文失败卡并带重试；历史项默认折叠完整提示词；`alt` 文案的规则。

## 通用规则（必须遵守）

- 仓库：Carmelo-Rose/deepseek-harness，基于最新 `main`（拆单时为 `b8657ad3747db12f41fc8ec025d3959c9ec3b63b`，已含 #280、#283、#284）。新开分支，开 **Ready** PR（不要 Draft），**PR 标题用中文**。
- **只写代码推 PR，不跑任何检测**：typecheck、lint、build、单测、快照、文档门一律不跑。检测由开发经理打 runner 标签后在服务机上跑。
- PR 正文：
  - 列出本 PR 对应的每张卡和 Notion 链接（见下文卡清单）。
  - Testing 一节只写**测试设计**和**新增或修改的单测**，不写任何运行结果。
  - 设 **Open questions** 一节：卡面口径不清的地方，先按卡面最保守的做法实现，并在这里逐条列出。
- 不碰 #279 的范围：首页快捷任务卡和占位（`HeroStarters.tsx`、`HeroShell.module.css`、`composer/starter-activations.ts`、`ui-image2` 的 `template-cards.ts` / `ProductImagePrompt.*`），也不改首页大标题。
- 不改 `.github/workflows`，不合并，不部署。
- 风格：克制、有质感。不加彩色卡通小图案，不用 emoji 当图标；需要图标时用 `@deepseek-ai/dsh-client-ui-primitives` 里现有的线性图标。文案用简短中文人话，不出现 Agent、终端、Cordis、session-ID、服务器路径、英文报错这类词。
- 各包 `locales.ts` 的中英文两份都要改。新加的 key 放在本包对应块的末尾并集中排列，尽量不改其他组会动的 key，减少和并行 PR 的文本冲突。
- 涉及持久化格式或公开 API 时，按仓库 `AGENTS.md` 的规则处理（类型变更确认、升级指南等）。不确定就在 Open questions 里写明，不要自己扩大范围。
