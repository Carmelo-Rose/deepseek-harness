# G7 菜单命名、「/」指令、会话列表与开发者信息收敛

建议档位：**medium**。以文案和显示条件为主，横跨多个前端包，每处改动都小。难点在「客户版隐藏开发向内容」的开关口径，这一点要 Jalen 定；没定之前一律按最保守的做法处理：只改文案，隐藏项不做，或做成默认不变的开关。

## 对应卡

1. [UX-P1] 「标准模式」菜单全是开发者术语（P1-02）：https://app.notion.com/p/4184b730c82381f5bb16e07ab07a80ed
2. [UX-P1] 侧栏与输入区两个「更多」同名但功能不同（P1-04）：https://app.notion.com/p/4184b730c82381ec9bb5c2bed84138ba
3. [UX-P1] 会话列表同名无法区分，工作区名为英文（P1-05）：https://app.notion.com/p/4184b730c82381178a31c715ebb09101
4. [UX-P1] 「/」指令列表大量英文并夹杂内部术语（P1-06）：https://app.notion.com/p/4184b730c823816d8213d7829c5b8518
5. [UX-P1] 普通模式 @「对话」候选向租户露出 session-ID 和服务器目录路径：https://app.notion.com/p/4184b730c82381898ee0c08b61e0d2ea
6. P2 汇总中的 P2-02、P2-03、P2-09、P2-11、P2-12：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 每张卡要改成什么

### P1-04 两个「更多」（口径明确，直接做）
- 你要做：「侧栏『更多』改名『插件市场』，输入区『更多』改名『更多工具』」。
- 验收：侧栏按钮可见文字和无障碍名称都是「插件市场」；输入区按钮是「更多工具」（现有 key `'input.moreTools': '更多 {count}'` 带数量，保守做法是改成「更多工具 {count}」，或者去掉数量，写进 Open questions）。
- 线索：`packages/client/ui-sidebar/src/client/locales.ts`（`'panels.more'`）、`packages/client/ui-conversation/src/client/locales.ts`（`'input.moreTools'`。#279 也改了这个文件，只改这一个 key）。

### @「对话」候选露 session-ID 和路径（口径明确，直接做）
- 你要做：「@『对话』候选只显示会话标题，不露出 session-ID 和服务器路径，空会话不列」。
- 卡上的说明：29090 用 tester（member）测试时，候选里出现原始 session-ID 和 `/workspace/dsh-gw-test/data/tenants/tester/scratch/…` 这类路径，空会话也被列出。证据在 `/workspace/dsh-ux-fix-sample/tenant/283-74ca1b26/`。
- 验收：
  - 候选的名称只显示会话标题；没有标题时显示「未命名对话 · 时间」，不显示 ID。
  - 描述里不显示任何服务器路径，只保留相对时间。
  - 空会话（没有消息）不列出。
- 线索：`packages/client/ui-reference/src/client/index.ts` 第 107–120 行（`candidate.displayTitle ?? candidate.label`）和第 265–290 行的 `sessionCandidate`（`abbreviateHomePath(candidate.cwd, home)`）；空会话过滤和 label 的来源在后端 `packages/context/session-reference`。

### P1-05 会话同名、工作区名英文
- 你要做：「生图会话标题自动带上提示词或模板名加时间；工作区默认名用中文」。
- 本组要做：生图会话标题从「生成图片-MMDD」改成「模板名或提示词前几个字 · MMDD HH:mm」。
- 线索：`packages/media/image2-mode/src/index.ts` 第 120 行的 `IMAGE2_TITLE_PREFIX`，以及第 1854 行附近的命名函数。**只动标题相关代码**，G2 会改同一个文件的 `generate` 失败路径。
- 工作区名「reference」：这是目录名，由 `packages/client/ui-workspace/src/client/tree.ts` 第 133 行附近的逻辑取 basename 得到，不是写死的默认名。要不要给目录起中文显示名、默认叫什么，是产品口径。保守做法是不改，写进 Open questions。
- 库存核对的「未命名」由 G3 的 P1-12 处理；去 logo 同名会话由 G4 的 N4 处理。本组不重复做。

### P1-06 「/」指令列表
- 你要做：「技能和指令说明全部中文化，开发向技能对客户隐藏；页面加载时不要自动弹出候选框」。
- 本组要做：
  - 面向客户的指令和技能都给中文名称和中文说明，包括 `goal`、`plan`、`compact`、`permission`、`inventory-reconciliation` 等。`packages/client/ui-inventory-reconciliation/src/index.ts` 第 23 行的描述 `'Record a reconciliation completed by the inventory workbook shortcut.'` 要加中文展示。优先给「/」列表加中文展示层，不改技能给模型看的英文 description，以免影响模型行为。
  - 页面加载或刷新时，草稿里留着的 `/` 不再自动弹出候选框，只在用户输入时弹出。线索：`packages/client/ui-input-trigger/src/client/index.ts`、`packages/client/ui-commands/src/client/*`。
  - 隐藏开发向技能（dsh-doc、office-*、权限）：口径待 Jalen 定，看下面的「客户版开关」。
- 线索：`packages/client/ui-commands/src/client/{presentation.ts,option-groups.ts,locales.ts}`、`packages/client/ui-skill/src/client/*`、`packages/preset/agent-preset/skills/dsh-doc/SKILL.md`（只读，不改 description）。

### P1-02 / P2-02 / P2-03 / P2-12 开发者内容收敛（口径待 Jalen 定）
- P1-02 你要做：「客户版默认隐藏除标准模式外的选项，或改成业务目的命名并去掉开发者术语」。
- P2-02 建议：上传日志改为首次使用时明确询问；客户版默认关闭代码工作视图。
- P2-03 建议：客户版隐藏会话 ID、轨迹、轮次和上下文统计，放到「开发者模式」。
- P2-12 建议：插件页、设置页的开发者项在客户版隐藏，或折叠到「高级 / 开发者」；插件页加载时给骨架屏。
- 本组**先做口径无争议的部分**：
  - P1-02：四个模式的说明去掉「Agent、终端、编写插件」这类词，改成按用途描述（如标准模式写「日常处理文件和资料」）。模式名本身和要不要隐藏，等 Jalen 定。
  - P2-12：插件页加载期间给骨架屏，替代约 5 秒的全灰按钮。
- **先不做、只在 Open questions 里写方案**：
  - 隐藏 PTC、极简、创造模式。
  - 改变「上传 Session Log」和「显示代码工作视图」的默认值。
  - 隐藏「复制会话 ID」、「对话 / 轨迹」、「1 轮 1 步」、「上下文已用」、「已注入上下文」。
  - 收起设置左栏的「Agent 预设」「内置插件」和「打开配置文件」。
  - 以上都依赖「客户版」怎么判定，可选的几种是：网关 member 角色（`ui-chat/src/member-general-lock.ts` 已有成员锁）、BC 网关 `features.yaml` 按角色关掉，或者 dsh 自己加一个开关。这个由 Jalen 定。
- 线索：`packages/client/ui-agent-preset/src/client/locales.ts`（第 86–119 行）、`ui-settings-general`、`ui-settings-session-log`、`ui-conversation/src/client/locales.ts`（`header.copySessionId`）、`skeleton/ConversationHeader.tsx`、`ContextMeter.tsx`、`ui-chat/src/client/locale.ts`（`stats.counts`、`message.stepProcess.done.context`）、`ui-plugin-manager`、`ui-settings-plugins`。

### P2-09 更多操作菜单
- 建议：改为「导出对话记录」，并说明「应用」指什么。
- 本组要做：「下载 Session 日志」改为「导出对话记录」；「在应用中打开」改为写明打开到哪里，具体用语以 `ui-open-in-app` 实际打开的目标为准，不确定就写进 Open questions。
- 线索：`packages/session-query/session-log-export/src/client/locales.ts`、`packages/client/ui-open-in-app/src/client/locales.ts` 和 `locale/zh.json`。

### P2-11 自动化任务表单
- 建议：改成「每次运行结果放在：同一个对话里 / 每次新开对话」；工作区名中文化。
- 本组要做：「执行位置：新建会话并复用」改成「运行结果放在：同一个对话里 / 每次新开对话」；「关联工作区」的取值跟随 P1-05 的口径，不单独改。
- 线索：`packages/client/ui-schedule/src/client/task-manager-locales.ts`。

## 涉及文件（预计）

- `packages/client/ui-sidebar/src/client/locales.ts`
- `packages/client/ui-conversation/src/client/locales.ts`（只改 `input.moreTools`，#279 也改这个文件）
- `packages/client/ui-reference/src/client/index.ts`、`packages/context/session-reference/*`
- `packages/media/image2-mode/src/index.ts`（只动标题相关代码）
- `packages/client/ui-commands/src/client/*`、`ui-input-trigger/src/client/index.ts`、`ui-skill`、`ui-inventory-reconciliation/src/index.ts`（只改第 23 行的描述，G3 会改同包的 `src/client/*`）
- `packages/client/ui-agent-preset/src/client/locales.ts`、`ui-plugin-manager`（骨架屏）
- `packages/session-query/session-log-export/src/client/locales.ts`、`ui-open-in-app`、`ui-schedule/src/client/task-manager-locales.ts`
- 对应 tests（只新增或修改，不运行）

## 测试设计

- @ 候选：不含路径和 ID，空会话被过滤。
- 生图会话标题的生成规则。
- 带 `/` 的草稿在页面加载时不弹出候选框，输入时弹出。
- 指令中文展示层的映射。
- 菜单名和无障碍名称的断言。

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
