# G5 罗盘报告：裂图占位、图例与口径、追问预填

建议档位：**medium**。改动基本集中在 `ui-luopan-report` 一个前端包。P1-20 要把内部规则从输入框挪进不可见的上下文，需要查清 `ui-conversation` 现有的上下文注入或系统提示扩展点（`contract/context-producer.ts`、`contract/system-prompt.ts`）怎么用，但不需要新造机制。

## 对应卡

1. [UX-P1] 罗盘商品图加载失败只显示裂图，没有占位图（P1-18）：https://app.notion.com/p/4184b730c82381a7971cd5cfdeefefb7
2. [UX-P1] 罗盘报告数字没有图例，几处说法前后对不上（P1-19）：https://app.notion.com/p/4184b730c823814caf50f4c54484f7bd
3. [UX-P1] 「追问报告」往输入框里塞了一大段内部指令（P1-20）：https://app.notion.com/p/4184b730c823815eb384fc13b7cbe9c3
4. P2 汇总中的 P2-16（品类筛选重复，「筛选」被当成一个选项）：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 每张卡要改成什么

### P1-18 裂图占位
- 你要做：「商品图加载失败时显示统一的『暂无图片』占位；预览弹窗提示并提供打开商品页链接」。
- 验收：
  - 列表、网格、放大预览三处在图片加载失败或没有图片地址时，都显示统一的中性灰「暂无图片」占位，不出现浏览器裂图。
  - 网格角标（如「↑190 #10」）不压在占位上，排版正常。
  - 预览弹窗写「图片加载失败」，有商品链接时给「打开商品页」。
  - 没有图片位的那一行（如「空顶遮阳帽」）也显示占位。
- 说明：测环的图片是假地址，这是数据限制，不用修数据，只做兜底。
- 线索：`packages/experimental/ui-luopan-report/src/client/ReportPanel.tsx` 第 466、497 行的 `<img>`（加 `onError` 状态和占位组件）、`report.module.css`。

### P1-19 图例与口径
- 你要做：「升幅等数字加图例；金额写明周期；两个视图注明口径；缺商品名时不要直接显示长 ID」。
- 卡面建议：
  - 名次图例如「名次 ↑190：从第 200 名升到第 10 名」。
  - 摘要里列出二级类目。
  - 两个视图分别注明口径，如「异动明细 = 本批次对比上批次」。
  - 缺名称时显示「未知商品（ID 末 4 位）」。
- 本组要做：
  - 「↑N」「#A → #B」旁加图例或 tooltip。
  - 摘要「覆盖 N 个二级类目」处列出这些类目名。
  - 异动明细和榜单快照的视图标题下各加一行口径说明。
  - 商品名为纯数字长 ID 时显示「未知商品（ID 末 4 位）」。
  - 「批次冻结」改成客户能看懂的说法（保守写「数据截至 {time}（北京时间）」）。
- 保守做法（写进 Open questions）：
  - 「支付金额 2.5k–5k」的统计周期必须来自数据源字段；数据里没有周期字段就不要自己编，先显示「统计周期以平台为准」，并在 Open questions 里说明。
  - 两个视图里同一商品价格和升幅对不上、名称不同、#88 排在 #10 前面，这几条可能是夹具数据问题。本 PR 只核对前端排序和取值有没有 bug：有就修；没有就不改数据，只加口径说明。
- 线索：`ui-luopan-report/src/client/{ReportPanel.tsx,ReportCard.tsx,report-definition.ts,report-time.ts,locales.ts}`（`frozen: '批次冻结 · {time} · 北京时间'`）。后端 `packages/experimental/tool-luopan/src/db.ts` 只读，不改。

### P1-20 追问报告预填
- 你要做：「追问预填改成客户能看懂的一句话和快捷选项；内部规则放到后台提示词」。
- 验收：
  - 点「追问报告」后，输入框只预填一句人话（如「帮我挑出最值得关注的 5 个商品」），旁边有 2–4 个快捷追问选项。
  - `reportId`、查询工具规则、区间比较规则不再出现在输入框里，改由不可见的上下文随这次发送带给模型，模型侧行为不变。
- 线索：`ui-luopan-report/src/client/locales.ts` 第 21 行和第 52 行的 `prompt`；`ui-conversation` 的 `contract/context-producer.ts`、`contract/system-prompt.ts`、`submit-interceptors`。只使用这些现有扩展点，不改 `ui-conversation` 的核心文件。
- 快捷选项的文案先用卡上的例子加两三条保守的（如「哪些品类涨得最快」「和上一批相比有什么变化」），写进 Open questions 请原型确认。

### P2-16 品类筛选
- 建议：品类只保留一种控件；下拉默认值改成「全部异动」。
- 验收：「全部」按钮和「全部品类」下拉不再同时出现，保留一种（保守做法是保留下拉）；「异动类型」默认项显示「全部异动」，不显示「筛选」。
- 线索：`ReportPanel.tsx` 第 21、109 行附近，`locales.ts` 的 `filter: '筛选'`、`allCategories`。

## 涉及文件（预计）

- `packages/experimental/ui-luopan-report/src/client/*`
- 如需新增上下文提供者，放在 `ui-luopan-report` 包内
- 对应 tests（只新增或修改，不运行）

## 测试设计

- `<img>` 的 `onError` 会切换到占位。
- 名称兜底函数：纯数字长 ID 显示为末 4 位。
- 追问预填文本里不含 `reportId=`，隐藏上下文里含 `reportId`。
- 筛选控件的默认值。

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
