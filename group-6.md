# G6 商品违禁检测：摘要计数、未绑定表格说明、检查项说明、后台任务角标

建议档位：**medium**。摘要计数和明细不一致，要在后端 `product-compliance` 的分组口径和前端展示两处一起对齐；「1 个后台任务」不消失要查任务结束状态是在后端没发出，还是在前端没清掉。范围集中，但需要排查。

## 对应卡

1. [UX-P1] 违禁检测「3 类暂无法判定」展开后是 5 项且原因是内部话（P1-21）：https://app.notion.com/p/4184b730c823811dbbd5e2a054d29af9
2. P2 汇总中的 P2-18（检查项名称像内部规则名，入口带「实验」）、P2-19（检测完成后顶部仍显示「1 个后台任务」）：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 每张卡要改成什么

### P1-21
- 你要做：「摘要数字与明细一致；未绑定商品表格时整组折叠成一句人话并给『去绑定』入口」。卡面建议的那句话是「未绑定商品表格，编码/成分/尺寸/上架确认未核对」。
- 验收：
  - 摘要里「N 类检查暂无法判定」的 N 等于展开后的项数，两处来自同一个计数来源。
  - 没有绑定或读不到商品表格时，这几项折叠成一行「未绑定商品表格，编码 / 成分 / 尺寸 / 上架确认未核对」，不再写「无法打开商品表格 / 请联系管理员检查商品表格后重试」。
  - 「重试」按钮写明重试什么，如「重新读取商品表格」。
- 「去绑定」入口：保守做法是先查现有的 `MasterPicker.tsx`（商品表格选择）能不能从报告里直接打开，能就接上；不能就只给文字说明「在发起检测时选择商品表格」，并写进 Open questions。
- 线索：
  - 后端：`packages/media/product-compliance/src/{master-evaluate.ts,presentation-zh.ts,overview-image.ts,excel.ts,wecom.ts}`（「暂无法判定」的计数和文案，企微文案也要同步）。
  - 前端：`packages/media/ui-product-compliance/src/client/{ReportPanel.tsx,ReportCard.tsx,grouping.ts,report-view.ts,MasterPicker.tsx,locales.ts}`（`cardProductUnchecked`、`uncheckedRows`、`retryProduct`）。

### P2-18
- 建议：检查项加一句说明（查什么、依据哪条规则）；功能稳定后去掉「实验」并上到常驻入口。
- 本组只做每个检查项标题下的一行中文说明，说明内容来自规则定义里已有的描述字段，没有就写保守的通用说明。
- 是否去掉「实验」角标、是否改成常驻入口属于产品口径，不做，写进 Open questions。
- 线索：检查项定义在 `product-compliance`，展示在 `ui-product-compliance/ReportPanel.tsx`。

### P2-19
- 建议：检测完成后及时清掉「后台任务」提示，或改成「检测完成」。
- 验收：检测报告出来后，最多几秒内会话标题旁的「1 个后台任务」消失；刷新后也不再显示。
- 线索：先查违禁检测任务在后端 jobs 里有没有发出结束状态（`packages/media/tool-product-compliance/src/index.ts`、`packages/jobs/*`）。前端角标在 `packages/client/ui-jobs/src/client/JobListAction.tsx`、`locales.ts`（`count.idle.*`），以及 `ui-conversation/locales.ts` 的 `detail.jobs.count`。**优先修后端没结束的根因**；如果是通用的 `ui-jobs` 问题，改动尽量小，并在 PR 里说明影响面。

## 涉及文件（预计）

- `packages/media/product-compliance/src/*`、`packages/media/tool-product-compliance/src/index.ts`
- `packages/media/ui-product-compliance/src/client/*`
- 可能涉及 `packages/client/ui-jobs/src/client/*`
- 对应 tests（只新增或修改，不运行）

## 测试设计

- 分组计数函数：摘要 N 等于明细项数。
- 没有表格时的折叠文案。
- 任务结束事件发出后，角标计数归零。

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
