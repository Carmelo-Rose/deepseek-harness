# G3 素材入口、新建会话与会话链接

建议档位：**xhigh**。P1-11 要给每个会话一个独立 URL，而客户端目前完全没有 URL 路由：在 `packages/client` 里 rg `pushState`、`popstate`、`location.hash` 都搜不到。P1-14 要把草稿和模式的作用域从「跨会话、跨标签页」收紧到「单个会话」。P1-13 要和 #279 的「无图禁用发送」用同一套机制。这些都是架构层面的改动。

## 对应卡

1. [UX-P1] 刷新后生图模式被重置，会话没有独立链接（P1-11）：https://app.notion.com/p/4184b730c823811c8c61d7205f3e348d
2. [UX-P1] 新建会话带着上一会话的模式和预填文字（P1-14）：https://app.notion.com/p/4184b730c823813ca10dc1cea28c4c88
3. [UX-P1] 图片反推和口播去停顿没有上传位（P1-13）：https://app.notion.com/p/4184b730c82381a29b28fc7c36071bb8
4. [UX-P1] 库存核对直接弹选文件框，界面找不到模板（P1-12）：https://app.notion.com/p/4184b730c823814b905bfdcf7f4112a1

## 每张卡要改成什么

### P1-11 刷新保持生图模式，会话有独立链接
- 你要做：「生图会话刷新后保持模式和上次参数；每个会话给独立 URL」。
- 验收：
  - 生图后刷新，输入区仍是「图片生成 · 模型 · 比例 · 张数」，参数是上次的值。
  - 打开任意会话时，地址栏是这个会话的独立地址；复制到新标签页打开，进入的是同一个会话。
  - 浏览器前进和后退能在会话之间切换。
- 保守做法：URL 只作为当前浏览器、当前账号内的深链接，打不开时回到首页并给中文提示。不做跨账号分享和权限，「发给同事」的权限口径写进 Open questions。
- 线索：会话打开入口 `ctx.uiWorkspace.openSession`（`packages/client/ui-workspace`）、布局层（`ui-layout`）、`apps/web` 的入口；工具焦点 `packages/client/ui-conversation/src/client/composer/tool-focus.ts`、`tool-preferences.ts`、`session-store.ts`；生图参数在 `ui-image2`。生图参数的持久化尽量放进新文件，例如 `ui-image2/src/client/param-persistence.ts`，避免和 G1 的 `Image2Chip.tsx` 冲突。

### P1-14 新建会话回到干净状态
- 你要做：「『新建会话』回到干净的默认状态；草稿只在原会话内保留，不跨标签页同步」。
- 验收：
  - 在图片反推模式下点「新建会话」，新会话是普通模式，输入框为空。
  - 另开标签页进首页，不带入别的标签页的草稿、模板或 `/`。
  - 回到原会话，它自己的草稿还在。
- 线索：`packages/client/ui-conversation/src/client/stores.ts`（草稿按 `${CONVERSATION_STORE_KEY}.${sessionId}` 存进 localStorage）、`draft.ts`、`input/facade.ts`（`persistCurrentDraft`）、`composer/tool-preferences.ts`。要先查清首页或空白会话为什么共用一个键、为什么会跨标签页同步。

### P1-13 必须先给素材的入口统一成上传卡片
- 你要做：「必须先给素材的入口统一做成上传卡片；素材没选时发送按钮置灰」。建议是带「上传图片 / 选择视频」按钮的卡片。
- 验收：
  - 点「图片反推」后，输入区出现带「上传图片」按钮的素材卡；没选图时发送按钮置灰，`disabled` 写在 DOM 上。
  - 「口播去停顿」关掉系统选文件框后，「请先选择一条视频」旁有「选择视频」按钮，没选视频时发送置灰。
- 依赖：#279 新增了 `ui-conversation/src/client/composer/send-hold.ts`，用来让「需图模板无图时禁用发送」。**如果 #279 已合入 main，就复用 send-hold；没合入就自己在 `ui-image-to-prompt` 和 `ui-script-cut` 的芯片里实现最小的「无素材禁用发送」，不要新建一套和 send-hold 同名或同职责的通用模块**，并在 Open questions 里写明以后要合并到 send-hold。
- 线索：`packages/media/ui-image-to-prompt/src/client/ImageToPromptChip.tsx`、`packages/media/ui-script-cut/src/client/Intake.tsx`、两个包的 `locales.ts`（`请先选择一条视频`、`反推这张图片`）。

### P1-12 库存核对先给说明和模板
- 你要做：「点库存核对先给说明和『下载模板』；会话自动命名为库存核对加文件名」。建议的说明内容是需要哪几张表、哪些列、示例截图。
- 验收：
  - 点「库存核对」不再直接弹系统选文件框，先出现一张说明卡，写明需要的表和列，并有「下载模板」和「选择文件」两个按钮。
  - 「下载模板」下载的 `.xlsx` 能通过现有表头校验。
  - 发送后会话名是「库存核对-文件名」，不是「未命名」。
- 保守做法：模板由 `packages/client/ui-inventory-reconciliation/src/client/workbook.ts` 里现有的表头常量生成（`DEBT_HEADERS`、`['款式编码', PRODUCT_CODE, …, '总计']`），不自己编列名。说明文案只列代码里已有的表和列；示例截图先不做，写进 Open questions。
- 线索：`ui-inventory-reconciliation/src/client/Chip.tsx`、`workbook.ts`、`locales.ts`、`run.ts` 或 `submission.ts`（会话命名）。

## 涉及文件（预计）

- `packages/client/ui-conversation/src/client/{stores.ts,draft.ts,input/facade.ts,composer/tool-focus.ts,composer/tool-preferences.ts,composer/session-store.ts}`
- `packages/client/ui-workspace`、`ui-layout`，以及 `apps/web` 的入口路由（新增）
- `packages/client/ui-image2/src/client/param-persistence.ts`（新增，尽量不动 `Image2Chip.tsx` 和 `composer.ts`）
- `packages/media/ui-image-to-prompt/src/client/*`、`packages/media/ui-script-cut/src/client/Intake.tsx`
- `packages/client/ui-inventory-reconciliation/src/client/*`
- 对应 tests（只新增或修改，不运行）

## 测试设计

- 草稿存储键按会话隔离，新建会话时工具焦点和草稿为空。
- URL ↔ 会话的双向同步：打开会话时写 URL，`popstate` 时切会话，URL 无效时回首页。
- 生图参数刷新后恢复。
- 无素材时发送 `disabled`。
- 模板生成的表头与 `workbook.ts` 的校验一致；会话命名规则。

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
