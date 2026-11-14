# G1 输入区芯片、窄屏布局与不可用功能提示

建议档位：**high**。根因落在共享的 `ModeChip` 容器查询和输入区一行排布的测量逻辑上，会影响所有插件芯片。改动跨 `ui-primitives`、`ui-conversation`、`ui-image2`、视频两个包，还要定位「视频反推」在纯文本模型下是哪一层把芯片卸掉的。

## 对应卡

1. [UX-P1] 窄屏下输入区芯片只剩图标没有文字（P1-03）：https://app.notion.com/p/4184b730c823817b9df8c0722d947c1d
2. [UX-P1] 切到纯文本模型后「视频反推」芯片悄悄消失（P1-07）：https://app.notion.com/p/4184b730c82381f8b8b3d2b4166fef0b
3. [UX-P1] 窄屏下生图参数只剩图标，模板标题贴边被裁（P1-10）：https://app.notion.com/p/4184b730c8238105858cf71db139d59c
4. DSH UX 走查 P2 体验细节汇总（19 条）中的 P2-04、P2-05、P2-10，以及 P2-17 的芯片部分：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 每张卡要改成什么

注：这些卡没有单独的「验收标准」小节，下面以卡上的「你要做」和「建议改法」原文作为验收依据。

### P1-03 窄屏芯片
- 现象：390×844 下「图片生成 / 图片反推 / 视频反推」只剩 30px 的无字图标，无障碍树里只有 `button "打开生成图片模式"`。
- 你要做：「窄屏芯片改成可横向滑动的带文字胶囊，或至少保留短文字」。建议短文字为「生图 / 图反推 / 视频反推」。
- 验收：390 宽时三个芯片都有可见文字，可以横向滑动，也可以是短文字；1280 宽不回退。
- 线索：`packages/client/ui-primitives/src/ModeChip.module.css` 第 166–180 行的 `@container (max-width: 460px)` 会把带图标的 `.segment .text` 设为 `display:none`；`packages/client/ui-conversation/src/client/skeleton/tool-shortcuts-layout.ts` 负责一行放不下时收进「更多」。

### P2-17（只做芯片部分）
- 现象：1280 宽打开右侧罗盘报告后，对话栏被挤窄，芯片又只剩图标，和 P1-03 同源。
- 本组只修芯片在窄容器里保留文字；「报告默认全屏或独立页」属于产品口径，不做，写进 Open questions。

### P1-10 窄屏生图参数
- 你要做：「窄屏把生图参数收成一行可见当前值，点开再调；标题加左边距」。建议形态为「GPT 2.5 · 9:16 · 1 张 ▾」。
- 验收：390 宽时能看到模型、比例、张数的当前值，点开后可以调整；「灵感模板」标题不再贴左边（现在 x=0）；模板卡左右箭头不压在卡片上。
- 线索：`packages/client/ui-image2/src/client/Image2Chip.tsx`（参数段），模板 dock 的 CSS（`dock.scrollPrev/Next`），以及上面的 `ModeChip.module.css`。**不要改** `template-cards.ts` 和 `ProductImagePrompt.*`，这两处属于 #279。

### P1-07 / P2-04 不可用功能不悄悄消失
- P1-07 你要做：「不可用芯片保留但置灰，并提示当前模型不支持及可切换的模型」。例如悬停提示「当前模型不支持视频，切换到 xx 可用」。
- P2-04 建议：插件未开启时，在「更多」里保留置灰项，写「未开启，请联系管理员」。
- 验收：切到纯文本模型（如 Nemotron）后，「视频反推」仍在，呈置灰不可点，悬停或聚焦时有中文说明；切回支持视频的模型后恢复可用。
- 线索：`packages/media/ui-video-to-prompt/src/client/index.ts`、`VideoToPromptChip.tsx`。需要先查清是哪一层按模型把芯片移除的：插件加载、slot 注入还是芯片自身渲染，然后在那一层改成「保留 + disabled + 原因」。P2-04 涉及「未加载插件也要显示置灰项」，口径待定（见 Open questions），本 PR 最保守的做法是只做 P1-07 这一类「已加载但当前模型不支持」的置灰，P2-04 只在 PR 里写方案。
- 「切换到 xx 可用」里推荐哪个模型：从现有模型能力数据里取第一个支持视频的模型名，取不到就只写「当前模型不支持视频」。

### P2-05 清晰度下拉只有一个选项
- 建议：只有一个选项时不要做成下拉，或者直接隐藏。
- 验收：只有「标准」一项时，显示为不可展开的静态标签或不显示，不出现只有一项的菜单。
- 线索：`ui-image2` 里「清晰度」相关的参数段。

### P2-10 视频反推、视频生成的输入区排版
- 建议：两个模板合并成一个，浮层出现在输入框下方或外侧。
- 本组只做排版：「粘贴分享链接 / 选择本地文件」浮层不再盖住输入框占位文字；视频生成参数一行放不下时，「更多」不被挤到第二行。
- 「通用 / 镜头示意」两个模板选择是否合并属于产品口径，本 PR 最保守的做法是只把两处的可见名称和无障碍名称统一、区分清楚（如「风格模板」「镜头模板」），不合并功能，写进 Open questions。
- 线索：`packages/media/ui-video-to-prompt/src/client/VideoToPromptChip.*`、`packages/client/ui-generate-video/src/client/VideoChip.tsx` 及其 CSS。

## 涉及文件（预计）

- `packages/client/ui-primitives/src/ModeChip.module.css`、`ModeChip.tsx`
- `packages/client/ui-conversation/src/client/skeleton/tool-shortcuts-layout.ts`、`ComposerTools.tsx`、`ComposerTools.module.css`、`InputBar.module.css`（#279 也改了 `InputBar.module.css`，只做最小改动）
- `packages/client/ui-image2/src/client/Image2Chip.tsx` 及参数段、模板 dock 的 CSS，`locales.ts`
- `packages/media/ui-video-to-prompt/src/client/*`、`packages/client/ui-generate-video/src/client/*`
- 对应包的 `tests/*.client.spec.tsx`：只新增或修改，不运行

## 测试设计（写进 PR 的 Testing）

- `ModeChip` 在窄容器下仍渲染 `.text`，可用 jsdom 断言 class 和 DOM 结构。
- `tool-shortcuts-layout` 在宽度不够时的可见集合与「更多」行为。
- 纯文本模型下视频芯片渲染为 disabled，并带说明文案。
- 清晰度只有一个选项时不渲染菜单。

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
