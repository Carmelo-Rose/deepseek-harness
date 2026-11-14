

===== [UX-P1] 「标准模式」菜单全是开发者术语 | https://app.notion.com/p/4184b730c82381f5bb16e07ab07a80ed
你要做: 客户版默认隐藏除标准模式外的选项，或改成业务目的命名并去掉开发者术语 | 大小: 小 | 状态: 待处理
## 现象

首页输入框上方点「标准模式」，四个选项原文是：「标准模式 处理代码、文件和资料……Agent 会按需使用检索、编辑和终端等工具」「PTC 模式……批量调用工具」「极简模式 Agent 使用终端和图片读取工具……适合测试和对比其基础表现」「创造模式 用对话定制 DSH：让 Agent 编写插件……」。客户不知道 PTC 是什么，“代码/终端/插件”与卖货无关，容易误切。

## 复现步骤

1. 打开首页。
2. 点击输入框上方的「标准模式」，阅读四个选项的名称和说明。

## 证据截图

- <code>shots/09-mode-menu.png</code>
- <code>shots/09-mode-menu.aria.txt</code>

## 建议改法

> 面向客户的默认部署隐藏除标准模式外的选项，或改成按业务目的命名（如“日常助手 / 批量处理”），并去掉“代码、终端、Agent”这类词。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-02。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。「标准模式」菜单仍是 标准 / PTC / 极简 / 创造模式，描述含 Agent、终端、编写插件。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-02-mode-menu.png</code>、<code>P1-02-P1-04-menus.aria.txt</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 窄屏下输入区芯片只剩图标没有文字 | https://app.notion.com/p/4184b730c823817b9df8c0722d947c1d
你要做: 窄屏芯片改成可横向滑动的带文字胶囊，或至少保留短文字 | 大小: 小 | 状态: 待处理
## 现象

在 390×844 窄屏打开首页时，「图片生成 / 图片反推 / 视频反推」三个芯片只剩 3 个小图标，无文字也无提示，客户分不清哪个是哪个；只有「更多」保留文字。无障碍树里只剩 <code>button "打开生成图片模式"</code> 等，无可见标签。

## 复现步骤

1. 将窗口宽设为 390。
2. 打开首页，对照 1280 宽下的带文字芯片。

## 证据截图

- <code>shots/08b-home-390-clean.png</code>
- 对照 1280：<code>shots/02b-home-1280-clean.png</code>

## 建议改法

> 窄屏芯片改成可横向滑动的带文字胶囊，或至少保留短文字（“生图 / 图反推 / 视频反推”）。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-03。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。390 宽下「图片生成 / 图片反推 / 视频反推」仍是 30px 宽、无字的图标。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-03-home-390.png</code>、<code>P1-03-home-390.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 侧栏与输入区两个「更多」同名但功能不同 | https://app.notion.com/p/4184b730c82381ec9bb5c2bed84138ba
你要做: 侧栏「更多」改名「插件市场」，输入区「更多」改名「更多工具」 | 大小: 小 | 状态: 待处理
## 现象

侧栏「更多」弹出「浏览更多插件 / 创建你的插件」；输入框「更多」弹出「视频生成（实验）/ 库存核对 / 口播去停顿」。两个按钮名字一样，功能完全不同，客户找功能时容易点错地方。

## 复现步骤

1. 分别点击侧栏「更多」和输入框里的「更多」。
2. 对比两个菜单的内容和用途。

## 证据截图

- <code>shots/04-sidebar-more.aria.txt</code>
- <code>shots/03-input-more-chips.png</code>

## 建议改法

> 侧栏改名「插件市场」，输入区改名「更多工具」。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-04。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。侧栏「更多」是「浏览更多插件 / 创建你的插件」，输入区「更多」是业务工具，两个按钮仍同名。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-04a-sidebar-more.png</code>、<code>P1-04b-input-more.png</code>、<code>P1-02-P1-04-menus.aria.txt</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 会话列表同名无法区分，工作区名为英文 | https://app.notion.com/p/4184b730c82381178a31c715ebb09101
你要做: 生图会话标题自动带上提示词或模板名加时间；工作区默认名用中文 | 大小: 小 | 状态: 待处理
## 现象

侧栏工作区「reference」下，列表里连续 5 条都叫「生成图片-1106」（还有 7 条折叠），客户找不到自己要的那一次。工作区名「reference」是英文，含义不明。

## 复现步骤

1. 打开侧栏工作区列表。
2. 查看会话标题是否可区分，以及工作区名称。

## 证据截图

- <code>shots/02b-home-1280-clean.png</code>
- <code>shots/08c-sidebar-390.png</code>

## 建议改法

> 生图会话标题自动带上提示词前几个字或模板名 + 时间；工作区默认名用中文（如“我的工作区”）。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-05。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。侧栏仍有 7 个「生成图片-1106」，工作区名仍是「reference」；库存核对新会话仍叫「未命名」；新增 3 个同名「去logo-1113」。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-05-session-list-expanded.png</code>、<code>P1-05-session-list.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 「/」指令列表大量英文并夹杂内部术语 | https://app.notion.com/p/4184b730c823816d8213d7829c5b8518
你要做: 技能和指令说明全部中文化，开发向技能对客户隐藏；页面加载时不要自动弹出候选框 | 大小: 中 | 状态: 待处理
## 现象

首页输入框输入 <code>/</code> 后，指令列表出现大量英文和内部术语，例如「inventory-reconciliation Record a reconciliation completed by the inventory workbook shortcut.」「dsh-doc Use when a task needs facts about DeepSeek Harness (DSH) itself…Cordis API…」「office Create or edit Office files…」；<code>goal / plan / compact / permission</code> 等也是英文副标题。另外 <code>/</code> 草稿会被保存，重开页面时候选框直接自动弹出、盖住半个窄屏。

## 复现步骤

1. 在首页输入框输入 <code>/</code>，阅读指令列表文案。
2. 输入 <code>/</code> 后刷新或重开页面，观察候选框是否自动弹出。

## 证据截图

- <code>shots/06-slash-menu.aria.txt</code>
- <code>shots/08-home-390.png</code>

## 建议改法

> 技能/指令说明全部中文化，开发向技能（dsh-doc、office-\*、权限）对客户隐藏；页面加载时不要自动弹出候选框。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-06。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。输入 <code>/</code> 后仍有英文 inventory-reconciliation、dsh-doc（大段英文，含 Cordis API）、office 系列；刷新后 <code>/</code> 草稿还在，候选框自动弹出。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-06-slash-list.png</code> / <code>.aria.yml</code>、<code>P1-06b-reload-with-slash-draft.png</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 切到纯文本模型后「视频反推」芯片悄悄消失 | https://app.notion.com/p/4184b730c82381f8b8b3d2b4166fef0b
你要做: 不可用芯片保留但置灰，并提示当前模型不支持及可切换的模型 | 大小: 小 | 状态: 待处理
## 现象

把模型换成 Nemotron 后，输入区芯片从「图片生成 / 图片反推 / 视频反推 / 更多」变成「图片生成 / 图片反推 / 更多」。「视频反推」悄悄消失，没有任何提示。客户不知道功能为什么不见了，以为是 bug。

## 复现步骤

1. 将模型切换为纯文本模型（如 Nemotron）。
2. 对比切换前后输入区芯片是否还包含「视频反推」，以及有没有说明。

## 证据截图

- <code>shots/17-chat-newsession.aria.txt</code>
- 对比：<code>shots/13-chat-reply.aria.txt</code>

## 建议改法

> 不可用的芯片保留但置灰，悬停提示“当前模型不支持视频，切换到 xx 可用”。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-07。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。新会话继承 Nemotron 后，芯片只剩「图片生成 / 图片反推 / 更多」，「视频反推」无提示消失。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-07a-new-session-model-state.png</code>、<code>P1-07a-new-session-nemotron-chips.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 窄屏下生图参数只剩图标，模板标题贴边被裁 | https://app.notion.com/p/4184b730c8238105858cf71db139d59c
你要做: 窄屏把生图参数收成一行可见当前值，点开再调；标题加左边距 | 大小: 小 | 状态: 待处理
## 现象

390 宽下打开图片生成模式后，参数胶囊只剩 5 个小图标，看不到「GPT Image 2.5 / 标准 / 9:16 / 1 张」等当前值；「灵感模板」四个字顶到屏幕左边缘；模板卡左右箭头压在卡片上。

## 复现步骤

1. 将窗口宽设为 390。
2. 打开图片生成模式，对照 1280 宽下能看到的模型、比例、张数文字。

## 证据截图

- <code>shots/52-ig-mode-390.png</code>
- 对照 1280：<code>shots/51-ig-template-ecom-detail.png</code>

## 建议改法

> 窄屏把参数收成一行“GPT 2.5 · 9:16 · 1 张 ▾”，点开再调；标题加左边距。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-10。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。390 宽下生图参数仍是 5 个无字图标；「灵感模板」标题 x=0 贴边；左右箭头压在模板卡上。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-10-image-mode-390.png</code> / <code>.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 刷新后生图模式被重置，会话没有独立链接 | https://app.notion.com/p/4184b730c823811c8c61d7205f3e348d
你要做: 生图会话刷新后保持模式和上次参数；每个会话给独立 URL | 大小: 中 | 状态: 待处理
## 现象

生图完成后刷新页面，会话和图片都还在，但输入区从「图片生成 · GPT Image 2.5 · 1:1 · 1 张」退回普通对话模式（芯片变回「图片生成 / 图片反推 / 视频反推」），想“再来一张”要重新进模式、重新选比例。另外无论在哪个会话，地址栏都只是根路径，会话没有独立链接，无法收藏或发给同事。

## 复现步骤

1. 完成一次图片生成。
2. 刷新页面，观察生图模式和参数是否还在。
3. 查看地址栏是否有该会话的独立链接。

## 证据截图

- <code>shots/48-ig-result-hover.png</code>（刷新前）
- <code>shots/49-ig-after-reload.aria.txt</code>（刷新后）

## 建议改法

> 生图会话刷新后保持生图模式和上次参数；每个会话给独立 URL。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-11。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。生图模式改张数后刷新，退回普通对话模式，参数丢失；打开已有会话「生成图片-1113」时地址栏仍是 <code>/</code>。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-11a-before-reload.png</code>、<code>P1-11b-after-reload.png</code> / <code>.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 库存核对直接弹选文件框，界面找不到模板 | https://app.notion.com/p/4184b730c823814b905bfdcf7f4112a1
你要做: 点库存核对先给说明和「下载模板」；会话自动命名为库存核对加文件名 | 大小: 中 | 状态: 待处理
## 现象

从输入区「更多」点「库存核对」后，没有任何说明页或提示，直接弹系统选文件框（只收 <code>.xlsx</code>，可多选）。选一个无法读取的 <code>.xlsx</code> 并发送后，结果卡显示「无法读取工作簿，请在 Excel 中打开并另存为 .xlsx 后重试」+「重新选择文件」——这句报错是人话，体验不错；但代码里还有「表头与模板不符，请核对列名和顺序」「请用库存模板重新保存」等提示，而界面上没有任何地方能下载或查看“库存模板”。会话名还变成了「未命名」。

## 复现步骤

1. 打开输入区「更多」→「库存核对」。
2. 观察是否先有说明或模板下载，还是直接弹出选文件框。
3. 选一个无法读取的 <code>.xlsx</code> 并发送，查看报错和会话名。

## 证据截图

- <code>shots/60b-inventory-click.png</code>（点击后无说明）
- <code>shots/61-inventory-selected.aria.txt</code>
- <code>shots/62-inventory-invalid-result.png</code> / <code>shots/62-inventory-invalid-result.aria.txt</code>

## 建议改法

> 点「库存核对」先弹一个小说明（需要哪几张表、哪些列、示例截图）并提供“下载模板”；会话自动命名为“库存核对-文件名”。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-12。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。「库存核对」一点就直接弹系统选文件框，没有说明，也没有模板下载；非法表报「无法读取工作簿…另存为 .xlsx 后重试」+「重新选择文件」；会话名「未命名」。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-12a-inventory-file-selected.png</code>、<code>P1-12b-inventory-error.png</code> / <code>.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 图片反推和口播去停顿没有上传位 | https://app.notion.com/p/4184b730c82381a29b28fc7c36071bb8
你要做: 必须先给素材的入口统一做成上传卡片；素材没选时发送按钮置灰 | 大小: 小 | 状态: 待处理
## 现象

点「图片反推」芯片后，输入框自动填入「反推这张图片，生成可复用的 AI 生图提示词。」，发送按钮可点，但没有上传图片的位置或提示，“这张图片”指什么不清楚。从「更多」进入「口播去停顿」会自动弹出选文件框；关掉后芯片旁出现一行小字「请先选择一条视频」，但旁边没有“选择视频”按钮，发送按钮仍是可点状态。提示和按钮状态不一致。

## 复现步骤

1. 点「图片反推」芯片，观察有无上传位，以及发送按钮是否可点。
2. 从「更多」进入「口播去停顿」，关掉系统选文件框。
3. 查看「请先选择一条视频」提示旁是否有选择按钮，以及发送按钮状态。

## 证据截图

- <code>shots/63-image-reverse.png</code> / <code>shots/63-image-reverse.aria.txt</code>（<code>button "发送消息"</code> 无 disabled）
- <code>shots/66-script-cut.png</code> / <code>shots/66-script-cut.aria.txt</code>（<code>status: 请先选择一条视频</code> 与可用的发送按钮同时存在）

## 建议改法

> 这类“必须先给素材”的入口统一做成带“上传图片/选择视频”按钮的卡片；素材没选时发送按钮置灰。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-13。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。「图片反推」点后弹系统选文件框，取消后仍是预填文字、无上传位、发送可点；「口播去停顿」取消后显示「请先选择一条视频」，没有选择按钮，发送仍可点。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-13a-image-reverse-after-cancel.png</code>、<code>P1-13b-talking-pause-after-cancel.png</code>、<code>P1-13b-talking-pause.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 新建会话带着上一会话的模式和预填文字 | https://app.notion.com/p/4184b730c823813ca10dc1cea28c4c88
你要做: 「新建会话」回到干净的默认状态；草稿只在原会话内保留，不跨标签页同步 | 大小: 中 | 状态: 待处理
## 现象

在图片反推模式下点左上「新建会话」，新会话里仍是「图片反推」模式，输入框仍有「反推这张图片……」。客户以为开了一张白纸，其实带着上一步的状态。另外输入框草稿会跨标签页同步：在另一个标签页新开首页，也带着「生成这个产品的电商详情页」和电商详情页模板，以及早先输入的 <code>/</code> 让候选框自动弹出。

## 复现步骤

1. 进入「图片反推」模式（输入框已有预填文字）。
2. 点左上「新建会话」，观察新会话是否仍带着该模式和预填文字。
3. 另开一个标签页进入首页，观察草稿和模板是否被同步过来。

## 证据截图

- <code>shots/63b-newsession-keeps-mode.png</code> / <code>shots/63b-newsession-keeps-mode.aria.txt</code>
- 跨标签页草稿相关：<code>shots/52-ig-mode-390.png</code>、<code>shots/08-home-390.png</code>

## 建议改法

> 「新建会话」回到干净的默认状态；草稿只在原会话内保留。

## 来源

测试工程师 2026-11-13 客户视角走查报告：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-14。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。图片反推模式下点「新建会话」，仍带着模式和预填；另开标签页新建会话，也带着「反推这张图片…」草稿。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-14-new-session-after-reverse.png</code>、<code>P1-14b-other-tab-new-session.png</code>、<code>P1-13-P1-14-reverse-new-session.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 去 logo 结果卡说法自相矛盾，失败原因英文并露出服务器路径 | https://app.notion.com/p/4184b730c82381a0b01de94152add429
你要做: 结果卡改成「成功/失败张数」；失败原因中文化；去掉服务器路径；卡内放前后对比缩略图 | 大小: 中 | 状态: 待处理
## 现象

芯片路发送 2 张图（1 张成功、1 张失败）后的结果卡，标题写「并非全部图片都已去除 logo」，下面却写「已完成 2/2」「含 logo，已自动处理 2 张」，其实只成功了 1 张。失败原因原文是「ComfyUI is not configured for logo removal」，客户不知道 ComfyUI 是什么，也不知道该等、该重试还是该找人。卡片里还写着服务器上的绝对路径「输出目录 /home/box/dsh-3080-home/logo-store/…」。卡里没有缩略图，也没有处理前后对比，要点链接跳到另一页才能看到结果。第二次执行者 5 张图批次中，纹理底失败原因同样是这段英文。

## 复现步骤

1. 「更多」→「批量去 logo」，上传同时包含可处理图和纹理底图的文件夹并发送。
2. 查看结果卡的完成数、失败原因文案，以及是否露出服务器路径、是否有前后对比缩略图。

## 证据截图

- <code>shots/74-delogo-result.png</code> / <code>shots/74-delogo-result.aria.txt</code>
- 第二次执行者同类失败文案：<code>shots/87-delogo-chip-result.png</code>

## 建议改法

> 改成「成功 1 张 / 失败 1 张」；失败原因写成中文，例如“这张是纹理背景，需要高级修复服务，当前未开启，请联系管理员”；去掉服务器路径；卡内直接放前后对比缩略图和「下载」按钮。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-15。

## e8cf1cc9 复测

「已完成 2/2」与「并非全部完成」的自相矛盾，以及英文「ComfyUI is not configured…」都已消失。现在的结果卡写「处理结束，有图片未完成 / 已处理 2/2 张 / 1 张未完成，原图已保留」。

还剩的问题：

- 仍然露出服务器绝对路径，形如「已保存到 /home/box/dsh-3080-home/logo-store/\<批次ID>」，还多了「复制路径」按钮。
- 卡内仍然没有缩略图、对比和下载。
- 没写哪一张没完成，也没写原因；后端 batch.json 里仍是英文 ComfyUI 报错，只是不展示了。

缺少预览、下载、对比和失败说明的部分，由新问题 <mention url="https://app.notion.com/p/4184b730c82381b5a729efeb59151447">[UX-P1] 去 logo 结果卡和独立页没有成品预览、下载和对比，也不说明哪张没完成</mention> 继续跟踪。本卡保持「待处理」。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>LOGO-03-progress-3000ms.png</code>、<code>LOGO-03-result-card.aria.yml</code>。来源：报告第 8.3 节。



===== [UX-P1] 去 logo 独立页入口难找，看起来像开发页面 | https://app.notion.com/p/4184b730c8238120a889d58f8495d78c
你要做: 「更多」里给独立页入口并加返回链接；上传改中文按钮且支持单张图；隐藏未上线的「去水印」 | 大小: 中 | 状态: 待处理
## 现象

去 logo 独立页在主界面导航里没有入口，只有芯片结果卡里的「在去 logo 页面调整框选」能跳过去，地址是 <code>/api/product-pipeline/…</code>；页面上也没有回主界面的链接。上传控件是浏览器原生的英文「Choose Files / No file chosen」。「去水印」按钮置灰，旁边标着「预留，待定」，这是内部占位文案。标签写的是「上传文件夹或图片」，实际只能选文件夹，不能单选一张图（上传控件是文件夹选择）。

## 复现步骤

1. 在主界面导航、「更多」菜单里查找去 logo 独立页入口。
2. 从结果卡「在去 logo 页面调整框选」进入独立页。
3. 查看上传控件文案、是否支持单张图、以及「去水印」按钮状态和旁注。

## 证据截图

- <code>shots/75-delogo-standalone.png</code>
- <code>shots/75-delogo-standalone.aria.txt</code>
- <code>shots/85-standalone-390.png</code>（390 宽排版正常）

## 建议改法

> 主界面「更多」里给独立页一个入口（如“批量去 logo（高级）”），页面加返回链接；上传改成中文按钮，支持单张图；没上线的「去水印」先隐藏。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-16。

## e8cf1cc9 复测

独立页已改成只读进度页。

已解决的部分：有「返回主页面」链接；英文「Choose Files」、「去水印 预留，待定」、「上传文件夹或图片」都没了。

仍然存在的部分：

- 主界面没有入口，结果卡也没有链接，只能手敲 <code>/api/product-pipeline/logo-removal?batch=…</code>。
- 页面仍然显示服务器成品路径。
- 默认显示英文（见新问题 <mention url="https://app.notion.com/p/4184b730c8238183836bd870b314b2bf">[UX-P2] 去 logo 独立页语言跟着浏览器走，不跟主界面中文设置</mention>）。
- 原先「支持单张图上传」已不适用，因为页面不能上传了。

入口和互链问题由新问题 <mention url="https://app.notion.com/p/4184b730c823817bbc64f5ca0e85a470">[UX-P2] 去 logo 主界面和独立页之间没有互链</mention> 继续跟踪。本卡保持「待处理」。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-16a-standalone-nobatch.png</code>、<code>P1-16b-standalone-batch.png</code>、<code>P1-16c-standalone-batch-zh.png</code>、<code>P1-16-standalone.aria.txt</code>。来源：报告第 8.3、8.5 节。



===== [UX-P1] 「调整框选」不知道怎么调，前后对比滑块没有标注 | https://app.notion.com/p/4184b730c823812f8e05e3690da3ed27
你要做: 调整框选弹窗加标题和说明；滑块两端标「原图 / 去 logo 后」；放大后按钮改成「还原」 | 大小: 小 | 状态: 待处理
## 现象

点结果卡的「在去 logo 页面调整框选」，或在独立页点「调整这一张」后，结果页上看不到框，也没有说明。「调整这一张」弹出的窗口没有标题、没有说明，只有一张图（带红框）和「保存框选 / 标为无 logo / 关闭」三个按钮，客户不知道要拖框还是点框。完成后的对比滑块两端没有「原图 / 结果」标注：拖到最左是去掉 logo 的结果，拖到最右是原图，只能自己猜。「放大 logo 区域」点了以后，按钮文字也不变。

## 复现步骤

1. 从结果卡点「在去 logo 页面调整框选」，或在独立页点「调整这一张」。
2. 观察弹窗是否有标题和操作说明，以及红框该如何调整。
3. 查看前后对比滑块两端有无「原图 / 去 logo 后」标注，并点「放大 logo 区域」看按钮文案是否变化。

## 证据截图

- <code>shots/76-delogo-batch-page.png</code>
- <code>shots/82-standalone-adjust.png</code> / <code>shots/82-standalone-adjust.aria.txt</code>（<code>dialog</code> 无名称）
- <code>shots/77-delogo-zoom.png</code>
- <code>shots/78-delogo-slider-0.png</code>
- <code>shots/78b-delogo-slider-100.png</code>

## 建议改法

> 弹窗加标题和一句说明，例如“拖动红框盖住 logo，后面的图都按这个位置处理”；滑块两端标「原图 / 去 logo 后」；放大后按钮改成「还原」。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-17。

## e8cf1cc9 复测

「调整这一张」、红框弹窗、前后对比滑块、「放大 logo 区域」都随独立页改版整块删除了，原来「不知道怎么调、滑块无标注」的问题因此消失。

但现在客户完全没法手动调框，也看不到前后对比。识别错了或失败的图在界面上无处补救。这条「没法补救」的缺口记入新问题 <mention url="https://app.notion.com/p/4184b730c82381b5a729efeb59151447">[UX-P1] 去 logo 结果卡和独立页没有成品预览、下载和对比，也不说明哪张没完成</mention>，不再作为本卡原交互文案问题继续改。本卡保持「待处理」，用于记录该功能被删除后的残留影响，整改以 N1 为准。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-16-standalone.aria.txt</code>（页面只有语言按钮）、<code>LOGO-03-result-card.aria.yml</code>。来源：报告第 8.3、8.6 节。



===== [UX-P1] 罗盘商品图加载失败只显示裂图，没有占位图 | https://app.notion.com/p/4184b730c82381a7971cd5cfdeefefb7
你要做: 商品图加载失败时显示统一的「暂无图片」占位；预览弹窗提示并提供打开商品页链接 | 大小: 小 | 状态: 待处理
## 现象

罗盘报告的列表和网格视图中，每个商品图位置都是浏览器默认的破图小图标，网格视图里「↑190 #10」这类角标直接压在破图上。点「放大查看」弹出的预览里，只有一个很小的破图图标加替代文字「冰丝防晒面罩 主图」。「空顶遮阳帽」整条连图片位都没有，价格显示「—」。客户会以为报告坏了。

说明：图片加载不出是测环数据的限制（商品图是假地址）；但加载失败时没有兜底占位，这是产品问题。因此罗盘整体报断。

## 复现步骤

1. 打开侧栏夹具会话「服配 · 2026-07-08」，点「查看完整报告」。
2. 分别查看列表视图、网格视图的商品图位置。
3. 点「放大查看」，观察预览弹窗在加载失败时的表现。

## 证据截图

- <code>shots/87-luopan-report.png</code>
- <code>shots/91-luopan-grid.png</code>
- <code>shots/92-luopan-zoom.png</code>

## 建议改法

> 加载失败时显示统一的“暂无图片”占位；预览弹窗里提示“图片加载失败，点此打开商品页”。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-18。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。罗盘报告的列表、网格、放大预览仍是浏览器裂图（4 张 cdn.example 图都没加载成功），没有占位；有一行连图片位都没有。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-18a-P2-17-report-list.png</code>、<code>P1-18b-report-grid.png</code>、<code>P1-18c-zoom-preview.png</code>、<code>P1-18-P1-19-P2-16-report-list.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 罗盘报告数字没有图例，几处说法前后对不上 | https://app.notion.com/p/4184b730c823814caf50f4c54484f7bd
你要做: 升幅等数字加图例；金额写明周期；两个视图注明口径；缺商品名时不要直接显示长 ID | 大小: 中 | 状态: 待处理
## 现象

罗盘报告里多处数字没有图例，几处说法前后对不上：

1. 「↑190」和「#200 → #10」都没有图例，客户要自己猜「↑190」是名次上升了 190 位。「支付金额 2.5k–5k」也没写统计周期。「批次冻结 · 2026-07-08 16:17」里的“批次冻结”是内部用语。
2. 摘要卡写「5 条异动 · 覆盖 2 个二级类目」，下面的表却只有一级类目「服装配饰 5」，看不到是哪两个二级类目。
3. 同一个商品「冰丝防晒面罩」（同一链接）在异动明细里是「¥99 · ↑190」，在榜单快照里是「¥44.9–110 · ↑50」，价格和升幅都对不上。同一链接在两个视图里还叫不同名字（「护颈防晒面罩」和「护颈冰丝袖套」）。
4. 榜单快照里有一条商品名直接是一串数字「3829057741566116251」，而且排在 #10 之前（名次 #88 排第一）。

说明：第 3、4 条可能和夹具数据有关，测试只记录页面上的实际显示，没有核对数据源。但缺名称时显示 ID、两个视图口径不说明，从客户角度都是问题。这也是罗盘整体报断的依据之一。

## 复现步骤

1. 打开「服配 · 2026-07-08」的完整罗盘报告。
2. 对照摘要卡、异动明细、榜单快照中的升幅、价格、类目和商品名。

## 证据截图

- <code>shots/86-luopan-session.aria.txt</code>
- <code>shots/87-luopan-report.aria.txt</code>
- <code>shots/88-luopan-detail.aria.txt</code>
- <code>shots/89-luopan-snapshot.aria.txt</code>

## 建议改法

> 数字旁加图例，例如“名次 ↑190：从第 200 名升到第 10 名”；金额写明周期；摘要里列出二级类目；两个视图分别注明口径（如“异动明细 = 本批次对比上批次”）；商品名缺失时写“未知商品（ID 末 4 位）”，不要直接显示长 ID。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-19。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。「↑190」「#200 → #10」仍无图例；「批次冻结」仍在；摘要写「覆盖 2 个二级类目」，表里只有一级类目「服装配饰 5」；冰丝防晒面罩在明细里是 ¥99 ↑190，在快照里是 ¥44.9–110 ↑50；快照里仍有一个商品名是数字 ID「3829057741566116251」。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>LP-01-session.png</code>、<code>P1-19-snapshot-view.png</code> / <code>.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 「追问报告」往输入框里塞了一大段内部指令 | https://app.notion.com/p/4184b730c823815eb384fc13b7cbe9c3
你要做: 追问预填改成客户能看懂的一句话和快捷选项；内部规则放到后台提示词 | 大小: 小 | 状态: 待处理
## 现象

点报告右上角「追问报告」后，输入框里自动填入 10 多行文字，包括「查询罗盘工具时请传 reportId="1"，以这份报告的批次为准」，以及「规则：点击、订单、支付金额都是区间，只比较档位高低……」。客户不敢改，也看不懂，像是在看系统内部说明。

## 复现步骤

1. 打开罗盘完整报告。
2. 点右上角「追问报告」，查看输入框预填内容（不要发送）。

## 证据截图

- <code>shots/93-luopan-ask.png</code> / <code>shots/93-luopan-ask.aria.txt</code>（截图后已清空输入框，未发送）

## 建议改法

> 输入框里只放一句客户能看懂的话（如“帮我挑出最值得关注的 5 个商品”）加几个追问快捷选项，内部规则放到后台提示词里。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-20。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。「追问报告」仍预填 10 多行内部指令（reportId="1"、查询工具规则、区间比较规则等）；已清空，未发送。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-20-followup-prefill.png</code> / <code>.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 违禁检测「3 类暂无法判定」展开后是 5 项且原因是内部话 | https://app.notion.com/p/4184b730c823811dbbd5e2a054d29af9
你要做: 摘要数字与明细一致；未绑定商品表格时整组折叠成一句人话并给「去绑定」入口 | 大小: 小 | 状态: 待处理
## 现象

商品违禁检测报告摘要写「3 类检查暂无法判定」，展开后列出「表格商品匹配、商品编码、商品成分、商品尺寸、运营上架确认」共 5 项，数字对不上。原因写「无法打开商品表格 / 商品表格还无法读取，请联系管理员检查商品表格后重试」，客户没上传过表格，不知道指哪张；「重试」按钮重试什么也没说明。

说明：本盒测环无商品表格属测环限制，但文案不友好算 UX。违禁检测主路径本身可走通（1 张图小样本）。

## 复现步骤

1. 「更多」→「商品违禁检测（实验）」，上传 1 张主图并开始检测。
2. 打开结果报告，对照摘要里的「暂无法判定」数量与展开后的明细。
3. 阅读无法判定原因和「重试」按钮说明。

## 证据截图

- <code>shots/80-compliance-expanded.aria.txt</code>
- <code>shots/81-compliance-forward.aria.txt</code>

## 建议改法

> 数字与明细一致；没有绑定商品表格时整组折叠成一句「未绑定商品表格，编码/成分/尺寸/上架确认未核对」，并给「去绑定」入口。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 UX-P1-21。

## e8cf1cc9 复测

e8cf1cc9 复测：仍存在。摘要写「3 类检查暂无法判定」，展开是 5 项（表格商品匹配 / 商品编码 / 商品成分 / 商品尺寸 / 运营上架确认）；原因仍是「无法打开商品表格 / 请联系管理员检查商品表格后重试」；「重试」没有说明。

证据（<code>shots-retest-e8cf1cc9/</code>）：<code>P1-21g-report-all-expanded.png</code>、<code>P1-21-P2-18-MINISO-report-expanded.aria.yml</code>。来源：<code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8.4 节。



===== [UX-P1] 去 logo 结果卡和独立页没有成品预览、下载和对比，也不说明哪张没完成 | https://app.notion.com/p/4184b730c82381b5a729efeb59151447
你要做: 结果卡和独立页补上成品预览、前后对比和下载；标明哪张未完成及原因；为识别错误或失败的图提供补救入口 | 大小: 中 | 状态: 待处理
## 现象

去 logo 第二期改版后，结果卡和独立页都没有成品预览、下载和前后对比，也不说明哪一张没完成、为什么没完成。客户只能拿到一个服务器路径，再点「复制路径」。原先独立页上的「调整这一张」手动框选已整块删除（原 UX-P1-17 的交互随之消失），识别错或失败的图在界面上无处补救。

本条与 UX-P1-17 的关系：P1-17 原来的「不知道怎么调、滑块无标注」随功能删除而不再成立，但删除之后留下的「没法补救」由本卡跟踪。

## 复现步骤

1. 「更多」→「批量去 logo」，上传同时包含成功和失败图的文件夹并发送。
2. 查看结果卡是否有成品预览、下载、对比，以及未完成项和失败原因。
3. 如能打开独立页，确认页上是否也没有预览、下载、对比或补救入口。

## 证据截图

- <code>shots-retest-e8cf1cc9/LOGO-03-result-card.aria.yml</code>
- <code>shots-retest-e8cf1cc9/P1-16-standalone.aria.txt</code>

## 建议改法

结果卡和独立页补上成品预览、前后对比和下载；标明哪一张未完成及原因；为识别错误或失败的图提供补救入口（或明确告知下一步怎么处理）。

## 来源

测试工程师在 e8cf1cc9 上的复测，见 <code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8 节。测环 <code>127.0.0.1:3080</code>，SHA <code>e8cf1cc9</code>，复测时间 2026-11-13 21:52–22:16 PST。证据目录：<code>shots-retest-e8cf1cc9/</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 N1。



===== [UX-P1] 普通模式 @「对话」候选向租户露出 session-ID 和服务器目录路径 | https://app.notion.com/p/4184b730c82381898ee0c08b61e0d2ea
你要做: @「对话」候选只显示会话标题，不露出 session-ID 和服务器路径，空会话不列 | 大小: 小 | 状态: 待处理
2026-11-14 测试工程师在 29090 用 tester（member）重测 #283 74ca1b26 时附带发现：普通模式下 @「对话」的候选把原始 session-ID 和服务器目录路径（/workspace/dsh-gw-test/data/tenants/tester/scratch/…）都露出来了，空会话也会列出。

证据：/workspace/dsh-ux-fix-sample/tenant/283-74ca1b26/



===== [UX-P1] 租户生图提交后无任务卡、无进度、无报错，失败完全无提示 | https://app.notion.com/p/4184b730c82381d59f2dd46527996142
你要做: 生图请求失败或超时时给出中文提示和重试入口；链路根因由运维查 | 大小: 中 | 状态: 待处理
2026-11-14 05:25 PST，测试在 29090 上用 tester 账号，在 #283 74ca1b26 版本下生 1 张 GPT Image 2.5 图（Jalen 同意的付费生图）。发出 POST /api/image2/generate 之后等了 5 分钟，一直没有任务卡、没有进度，也没有报错，草稿原样留在输入框。

证据在 /workspace/dsh-ux-fix-sample/tenant/283-74ca1b26/paid-run/。

## 根因（运维 2026-11-14 05:42 查明）

29090 当时没配生图的接口地址，后端在建任务卡之前就抛了错，请求没到供应商，也没扣费。这个错误只通过 RPC 回成 gateway/internal，前端只弹一个约 3 秒的 Toast，会话里不留记录，也不出任务卡，后端也不打日志。

建议交给高开处理：缺凭证或缺配置时，在会话里留一条持久的中文报错，同时后端打日志。



===== [UX-P2] 去 logo 主界面和独立页之间没有互链 | https://app.notion.com/p/4184b730c823817bbc64f5ca0e85a470
你要做: 若保留独立页，结果卡和主界面应提供入口；若不再需要，应明确下线 | 大小: 小 | 状态: 待处理
## 现象

主界面和去 logo 独立页之间没有互链。结果卡上没有跳转独立页的链接，独立页只能手敲 <code>/api/product-pipeline/logo-removal?batch=…</code> 地址打开。独立页已改成只读进度页，其存在的意义需要产品确认。

## 复现步骤

1. 完成一批去 logo，查看结果卡上是否有进入独立页的链接。
2. 确认主界面「更多」或导航里有没有独立页入口。
3. 手动打开独立页，确认是否只能靠手敲地址进入。

## 证据截图

- <code>shots-retest-e8cf1cc9/LOGO-03-result-card.aria.yml</code>
- <code>shots-retest-e8cf1cc9/P1-16-standalone.aria.txt</code>
- <code>shots-retest-e8cf1cc9/P1-16a-standalone-nobatch.png</code>

## 建议改法

若独立页仍要保留，结果卡和主界面应提供入口，独立页也能回到对应会话；若不再需要独立页，应明确下线并避免客户手敲接口地址。

## 来源

测试工程师在 e8cf1cc9 上的复测，见 <code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8 节。测环 <code>127.0.0.1:3080</code>，SHA <code>e8cf1cc9</code>，复测时间 2026-11-13 21:52–22:16 PST。证据目录：<code>shots-retest-e8cf1cc9/</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 N5。



===== [UX-P2] 去 logo 每批新建一个会话，同名且落在未分组 | https://app.notion.com/p/4184b730c8238126b21ef86b8701d61a
你要做: 会话名加上可区分信息；新会话归入当前工作区；发出后侧栏立即出现 | 大小: 小 | 状态: 待处理
## 现象

去 logo 每批都会新建一个会话。同一天的会话名完全相同：本次 3 批得到 3 个「去logo-1113」。新会话落在「未分组」，不在当前工作区 reference 下。第 1 批发出后，侧栏没有出现新会话，刷新后才出现（观察到 1 次）。

本条与 UX-P2-15 相关：侧栏和顶部名称现在一致且可读，但同名、未分组、刷新后才出现是第二期改版后的新问题。

## 复现步骤

1. 在当前工作区连续发送两批以上去 logo。
2. 查看侧栏会话名是否相同、是否落在当前工作区，以及发出后是否立刻出现。
3. 刷新后再对照会话列表。

## 证据截图

- <code>shots-retest-e8cf1cc9/P2-15-sidebar-before-reload.png</code>
- <code>shots-retest-e8cf1cc9/P2-15-sidebar-after-reload.png</code>
- <code>shots-retest-e8cf1cc9/P2-15-sessions-after-2-batches.aria.yml</code>

## 建议改法

会话名加上可区分信息（如文件夹名、时间或张数）；新会话归入当前工作区；发出后侧栏立即出现，不必刷新。

## 来源

测试工程师在 e8cf1cc9 上的复测，见 <code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8 节。测环 <code>127.0.0.1:3080</code>，SHA <code>e8cf1cc9</code>，复测时间 2026-11-13 21:52–22:16 PST。证据目录：<code>shots-retest-e8cf1cc9/</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 N4。



===== [UX-P2] 去 logo 独立页语言跟着浏览器走，不跟主界面中文设置 | https://app.notion.com/p/4184b730c8238183836bd870b314b2bf
你要做: 独立页语言跟随主界面设置，刷新后保持用户刚切换的语言 | 大小: 小 | 状态: 待处理
## 现象

去 logo 独立页的语言跟着浏览器走，不跟主界面的「中文」设置。本盒浏览器是 en-US，主界面是中文，独立页却默认显示英文「Remove logos in a batch / Processing finished / Output path」。点「中文」切过去以后，一刷新又变回英文。

## 复现步骤

1. 确认主界面设置语言为「中文」，浏览器语言为 en-US。
2. 打开去 logo 独立页，查看默认文案语言。
3. 点页面上的「中文」，再刷新，看是否又变回英文。

## 证据截图

- <code>shots-retest-e8cf1cc9/P1-16b-standalone-batch.png</code>
- <code>shots-retest-e8cf1cc9/P1-16c-standalone-batch-zh.png</code>
- <code>shots-retest-e8cf1cc9/P1-16-standalone.aria.txt</code>

## 建议改法

独立页语言跟随主界面的语言设置，并在刷新后保持用户刚切换的语言。

## 来源

测试工程师在 e8cf1cc9 上的复测，见 <code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8 节。测环 <code>127.0.0.1:3080</code>，SHA <code>e8cf1cc9</code>，复测时间 2026-11-13 21:52–22:16 PST。证据目录：<code>shots-retest-e8cf1cc9/</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 N2。



===== [UX-P2] 同一批次去 logo 结果卡和独立页口径不一致 | https://app.notion.com/p/4184b730c82381fea2f5eb5c5fb9aaf0
你要做: 结果卡和独立页统一口径，不要同时出现「已完成 2/2」和「失败 1」 | 大小: 小 | 状态: 待处理
## 现象

同一批次，结果卡和独立页口径不一致。结果卡写「已处理 2/2 张 · 1 张未完成」；独立页中文写「已完成 2/2 张 · 失败 1 张」。「已完成 2/2」和「失败 1」放在一起自相矛盾，这类问题原 UX-P1-15 就有，独立页改版后仍然出现。

## 复现步骤

1. 发送一批同时包含成功和失败图的去 logo 任务。
2. 对照结果卡与独立页上的「已处理 / 已完成 / 未完成 / 失败」文案是否一致、是否自相矛盾。

## 证据截图

- <code>shots-retest-e8cf1cc9/LOGO-03-progress-3000ms.png</code>
- <code>shots-retest-e8cf1cc9/P1-16c-standalone-batch-zh.png</code>

## 建议改法

结果卡和独立页使用同一套口径，例如统一写成「成功 x 张 / 失败 y 张」，不要同时出现「已完成 2/2」和「失败 1」。

## 来源

测试工程师在 e8cf1cc9 上的复测，见 <code>/workspace/dsh-ux-walk-20261113/report.md</code> 第 8 节。测环 <code>127.0.0.1:3080</code>，SHA <code>e8cf1cc9</code>，复测时间 2026-11-13 21:52–22:16 PST。证据目录：<code>shots-retest-e8cf1cc9/</code>。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。对应条目 N3。



===== DSH UX 走查 P2 体验细节汇总（19 条） | https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06
你要做: 汇总处理 19 条 P2 体验细节：含首次走查 12 条，以及补测新增的去 logo、罗盘、违禁检测细节 | 大小: 中 | 状态: 待处理
本卡汇总 2026-11-13 客户视角走查中的 19 条 P2 体验细节（首次 12 条，补测新增 7 条：UX-P2-13 至 UX-P2-19），不与 P0/P1 卡重复建项。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>。

## UX-P2-01 首页大标题每次打开换一句口号，说不清产品是做什么的

- 现象：多次新建会话或刷新首页，先后看到「一念成图，一镜成片」「每一帧都值得用心」「探索未至之境」「灵感有处安放」「所想，即所见」五句，都不说明“这里能做什么”；旁边还有「预览版」标签，客户会怀疑产品是否可用。
- 复现：多次新建会话或刷新首页，记录大标题文案。
- 证据：<code>shots/01-home-1280.aria.txt</code>、<code>shots/06-slash-menu.aria.txt</code>、<code>shots/02b-home-1280-clean.aria.txt</code>、<code>shots/20-imagegen-mode.aria.txt</code>、<code>shots/63-image-reverse.aria.txt</code>（各自的 <code>text:</code> 行）。
- 建议改法：首页固定一句功能型标题（如“商品图、视频、库存核对，一句话交给我”），口号放副标题。

## UX-P2-02 设置默认开着“上传 Session Log”和“显示代码工作视图”

- 现象：「在使用官方模型 API 时上传 Session Log 帮助改进 DeepSeek 模型与产品」默认打开，客户第一次进来没有被告知；「显示代码工作视图（轨迹、本轮代码差异、Agent 预设切换）」对电商客户无用但默认开着（会话顶部因此出现「对话 / 轨迹」标签）。设置左栏「Agent 预设」「内置插件」也是开发者概念。
- 复现：侧栏「设置」→ 通用设置，查看默认开关和左栏项。
- 证据：<code>shots/07-settings.png</code>、<code>shots/07-settings.aria.txt</code>、<code>shots/13-chat-reply.png</code>（顶部「轨迹」标签）。
- 建议改法：上传日志改为首次使用时明确询问；客户版默认关闭代码工作视图。

## UX-P2-03 会话页顶部和底部有开发者信息

- 现象：发送后的会话页顶部有「复制会话ID」、「对话 / 轨迹」标签；底部有「1 轮 1 步」「上下文已用 0%」；失败区里有「已注入上下文」。对客户都是噪音。
- 复现：发送一条消息后查看会话页顶部和底部。
- 证据：<code>shots/13-chat-reply.png</code>、<code>shots/13-chat-reply.aria.txt</code>。
- 建议改法：客户版隐藏会话 ID、轨迹、轮次/上下文统计，放到“开发者模式”。

## UX-P2-04 功能不可用时芯片直接隐藏，客户无从知道有这个功能

- 现象：本测环未加载 product-pipeline 时，「批量去 logo」芯片按设计不出现，客户完全不知道有这个功能。思路同 UX-P1-07（切到纯文本模型后「视频反推」芯片悄
[... 14991 bytes from the middle of line 1 omitted (the full text is 1 lines, 20990 bytes). Full text: /cursor/stores/user/grok-bot/agents/e5d5118b-04db-40fb-bc21-d33ec39d2903/assets/00b510e0226d529b197a3e8996aab5ee2b8ed9fbdd9b88cf5da44377ed8479dd.txt. To see more, run grep -o with a pattern or cut -b on that file with Shell; fetch only the part you need, in the same step as your next tool call if you can. ...]
任务」；浮层显示已结束，但角标不消失。证据：<code>P2-19a-bg-task-popover.png</code>、<code>P2-19c-after-5min-reload.png</code> / <code>.aria.yml</code>。


===== （补全）P2 汇总卡 UX-P2-04 起全文
## UX-P2-04 功能不可用时芯片直接隐藏，客户无从知道有这个功能

- 现象：本测环未加载 product-pipeline 时，「批量去 logo」芯片按设计不出现，客户完全不知道有这个功能。思路同 UX-P1-07（切到纯文本模型后「视频反推」芯片悄悄消失）。
- 复现：在未加载对应插件的环境打开输入区芯片和「更多」菜单。
- 证据：<code>shots/03-input-more-chips.png</code>；独立页 <code>/api/product-pipeline/logo-removal</code> 返回 404 见 <code>shots/30-delogo-standalone-404.png</code>。
- 建议改法：在「更多」里保留置灰项并写“未开启，请联系管理员”。

## UX-P2-05 「清晰度」下拉只有一个选项「标准」

- 现象：生图「清晰度」下拉打开后只有「标准」一项，做成下拉没有意义。
- 复现：进入图片生成模式，打开「清晰度」下拉。
- 证据：<code>shots/22-ig-quality.aria.txt</code>（menu 下只有 <code>menuitem "标准"</code>）。
- 建议改法：只有一个选项时不要做成下拉，或直接隐藏。

## UX-P2-06 生图历史里“提示词”是整段内部规则，客户看着像系统说明书

- 现象：用模板生成的记录，提示词显示为上千字的内部规则（「上传的这张图是要裂变的源图……必须保住：构图骨架……翻拍算不合格……」），客户自己写的话被淹没；屏幕阅读器给每张图、每个下载按钮读的也是这整段。会话里生成图的替代文字是文件哈希名（如 <code>387764b7….png</code>）。
- 复现：图片生成模式 → 「生图历史」，查看模板生成记录的提示词和图片替代文字。
- 证据：<code>shots/40-ig-history.png</code>、<code>shots/40-ig-history.aria.txt</code>、<code>shots/47-ig-result.aria.txt</code>。
- 建议改法：历史里显示“模板名 + 用户补充的那句话”，完整提示词折叠到“查看完整提示词”；图片替代文字用“模板名/提示词前 20 字 + 序号”。

## UX-P2-07 结果图上的操作只有图标、只在悬停时出现

- 现象：鼠标移到生成结果图上，右下角才出现 4 个图标（重新生成、作为参考图继续生成、拆分分镜、下载），左上角一个复选框。不悬停就看不到下载；图标没有文字，「拆分分镜」这种功能光看图标猜不出。触屏设备没有悬停。原图预览弹窗里只有图和关闭，没有下载。
- 复现：生成一张图后，先不悬停观察操作入口，再悬停查看图标；打开原图预览弹窗。
- 证据：<code>shots/47-ig-result.png</code>（未悬停）、<code>shots/48-ig-result-hover.png</code>（悬停）、<code>shots/41-ig-history-viewer.aria.txt</code>（预览弹窗只有 <code>img</code> 和「关闭原图预览」）。
- 建议改法：结果图下方常驻「下载 / 再来一张」两个带字按钮；预览弹窗加下载。

## UX-P2-08 模板列表里混着测试数据「QA-256-自存」

- 现象：灵感模板 / 管理模板列表第一项是 <code>QA-256-自存 我的模板</code>。这是测环数据，不是产品缺陷；给客户演示前应清掉。
- 复现：打开灵感模板或管理模板列表。
- 证据：<code>shots/50-ig-manage-templates.aria.txt</code>。
- 建议改法：给客户演示或验收前清理测环测试模板数据。

## UX-P2-09 「下载 Session 日志」「在应用中打开」对客户含义不明

- 现象：生图会话「更多操作」菜单只有「复制会话为 Markdown / 下载 Session 日志 / 在应用中打开 / 反馈」，结果图上也没有分享按钮。分享页在代码里属于违禁检测报告（本测环未加载，入口找不到，分享页本身未测）。其中「下载 Session 日志」「在应用中打开」对客户含义不明。
- 复现：打开已生成结果的会话「更多操作」菜单。
- 证据：<code>shots/43-session-more-actions.aria.txt</code>。
- 建议改法：改为“导出对话记录”，并说明“应用”指什么。

## UX-P2-10 视频反推、视频生成的输入区排版拥挤/遮挡，参数含义不清

- 现象：视频反推点芯片后，「粘贴分享链接 / 选择本地文件」浮层盖住了输入框占位文字。视频生成参数一排「通用 ▾ / 镜头示意 ▾ / 横屏 / 768p / 5 秒 / 参考素材」，“通用”和“镜头示意”两个都是模板选择（无障碍树里分别叫「生成模板」「选择视频模板」），客户分不清；「更多」被挤到第二行。
- 复现：分别点「视频反推」芯片和「视频生成」入口，观察浮层位置与参数命名。
- 证据：<code>shots/64-video-reverse.png</code>；<code>shots/65-video-gen.png</code> / <code>shots/65-video-gen.aria.txt</code>。
- 建议改法：两个模板合并成一个；浮层出现在输入框下方或外侧。

## UX-P2-11 自动化任务新建表单里有内部用语

- 现象：侧栏「自动化任务」→「新建自动化任务」。空态（「没有已开启的自动化任务」+ 新建按钮）和表单整体清楚，但「执行位置：新建会话并复用」「关联工作区：reference」对客户不直观。
- 复现：打开自动化任务空态，再点「新建自动化任务」查看表单用词。
- 证据：<code>shots/67-automation.png</code>、<code>shots/68-automation-new.aria.txt</code>。
- 建议改法：改成“每次运行结果放在：同一个对话里 / 每次新开对话”；工作区名中文化。

## UX-P2-12 插件页、设置页面向开发者，客户版应收起

- 现象：插件页内置项是「子智能体 / 网页搜索与获取 / Agent 循环 / 终端」，实验性插件有「变更请求与工作树（GitHub PR）」「自动授权审查」；设置左栏有「Agent 预设」「内置插件」、右上「打开配置文件」。打开插件页时先显示「正在读取插件…」约 5 秒，按钮全灰。
- 复现：打开插件页（注意加载过程）和设置页，查看面向客户时是否暴露开发者项。
- 证据：<code>shots/05-plugins.aria.txt</code>（加载中）、<code>shots/05b-plugins-loaded.aria.txt</code>、<code>shots/07-settings.png</code>。
- 建议改法：客户版隐藏或折叠到“高级/开发者”；插件页加载时给骨架屏。

## UX-P2-13 独立页要点两次提交；预计时间前后矛盾

- 现象：「提交处理」点完变成「确认提交」，没有说明为什么要确认两次；页面写「大约每张 1 秒」，上传 1 张后却显示「这批 1 张，预计约 1 分钟」。
- 复现：新标签页打开去 logo 独立页，上传文件夹后点「提交处理」，再看确认步骤和预计时间文案。
- 证据：<code>shots/81-standalone-fresh-upload.aria.txt</code>、<code>shots/83-standalone-confirm-step.aria.txt</code>。
- 建议改法：合并成一步，或在确认这一步写清会处理几张、会覆盖什么；预计时间口径统一。

## UX-P2-14 「送去 Image2」之后不知道去哪找

- 现象：点击后提示「已准备 1 张结果，可在 Image2 里继续使用。这一步不会自动出图。」，但页面上没说 Image2 是什么、在哪里，也没有链接。
- 复现：在去 logo 结果里点「送去 Image2」（不要继续出图）。
- 证据：<code>shots/79-delogo-send-image2.aria.txt</code>。
- 建议改法：改成「送去图片生成」，并附上“去图片生成使用”的链接。

## UX-P2-15 芯片批次的会话名不统一

- 现象：侧栏里显示「未命名」，会话顶部标题却是「reference」（工作区名）。
- 复现：走芯片路完成一批去 logo 后，对照侧栏会话名和会话顶部标题。
- 证据：<code>shots/74-delogo-result.png</code>。
- 建议改法：自动命名为“去 logo · 文件夹名 · 张数”。

## UX-P2-16 品类筛选重复，「筛选」被当成了一个选项

- 现象：罗盘报告品类一栏同时有「全部」按钮和「全部品类」下拉（下拉里还是「全部 / 帽子 / 面罩」）；「异动类型」下拉的默认选项叫「筛选」。
- 复现：打开罗盘完整报告，查看品类和异动类型筛选控件。
- 证据：<code>shots/87-luopan-report.aria.txt</code>、<code>shots/90-luopan-allcat.aria.txt</code>。
- 建议改法：品类只保留一种控件；下拉默认值改成“全部异动”。

## UX-P2-17 打开报告后对话栏被挤窄，输入区芯片又只剩图标

- 现象：1280 宽打开右侧罗盘报告后，中间对话栏只剩约三分之一，芯片「图片生成 / 图片反推 / 视频反推」都变成了无字图标（和 UX-P1-03 同源）。
- 复现：在 1280 宽下打开「查看完整报告」，观察中间对话栏宽度和芯片是否还保留文字。
- 证据：<code>shots/87-luopan-report.png</code>。
- 建议改法：报告默认全屏或独立页，对话栏折叠成浮动输入框。

## UX-P2-18 违禁检测检查项名称像内部规则名，且入口带「实验」标签藏在「更多」里

- 现象：「日文」「他牌信息」「主图 Logo（有 Logo、在左上角）」「人物图（右下角 AI生成 水印）」直接作为检查项标题，下面只有「未发现问题」，客户看不出具体查了什么。入口在「更多」菜单里，并带「实验」角标。补测已确认入口存在，先前 UX-P0-03「找不到入口」为测环未加载插件的误报；本条只保留入口位置和「实验」标签、检查项命名的体验问题。
- 复现：「更多」菜单查看「商品违禁检测」条目；检测完成后展开检查项标题和说明。
- 证据：<code>shots/80-compliance-expanded.aria.txt</code>、<code>shots/72-more-menu.aria.txt</code>。
- 建议改法：检查项加一句说明（查什么、依据哪条规则）；功能稳定后去掉「实验」并上到常驻入口。

## UX-P2-19 检测完成后顶部仍显示「1 个后台任务」

- 现象：违禁检测报告已出，会话标题旁一直是「1 个后台任务」，客户会以为还在跑。测试未再长时间观察，也可能是延迟清理。
- 复现：完成一次商品违禁检测并看到报告后，查看会话标题旁的后台任务提示是否还在。
- 证据：<code>shots/77-compliance-result.png</code>。
- 建议改法：检测完成后及时清掉「后台任务」提示，或改成「检测完成」；若只是延迟清理，也应在短时间内消失。

## 来源

测试工程师 2026-11-13 客户视角走查补测（报告第 6、7 节）：<code>/workspace/dsh-ux-walk-20261113/report.md</code>。测环 <code>127.0.0.1:3080</code>，SHA <code>cfce2410</code>，补测 PID 3943823。原走查卡：<mention url="https://app.notion.com/p/4174b730c82381ada4cac1d5b42a0b7c">DSH 全站客户视角 UX 与页面交互走查体验报告</mention>。本卡覆盖 UX-P2-01 至 UX-P2-19。其中 UX-P2-13 至 UX-P2-19 来自 2026-11-13 18:53–19:12 PST 补测（报告第 6、7 节）。

## e8cf1cc9 复测

卡级结论是「有变化」。19 条里 P2-13、P2-14、P2-15 有变化，其余 16 条仍存在。本卡保持「待处理」。证据目录：<code>shots-retest-e8cf1cc9/</code>。来源：报告第 8.3、8.4 节。

### P2-13 有变化

独立页的「提交处理 / 确认提交」两步和「预计约 1 分钟」都已删除，芯片路一步发送。原问题随功能删除而消失。

### P2-14 有变化

「送去 Image2」在结果卡和独立页上都已不存在。原文案问题消失，但去 logo 成品也没有通往「图片生成」的去处了。

### P2-15 有变化

侧栏和顶部名称现在一致，都是「去logo-1113」，会话名也可读了。但同一天每批都叫「去logo-1113」（本次 3 批出现 3 个同名），而且落在「未分组」，不在当前工作区，见新问题 <mention url="https://app.notion.com/p/4184b730c8238126b21ef86b8701d61a">[UX-P2] 去 logo 每批新建一个会话，同名且落在未分组</mention>。

证据：<code>P0-04-run1-done.png</code>、<code>P2-15-sidebar-before-reload.png</code>、<code>P2-15-sidebar-after-reload.png</code>、<code>P2-15-sessions-after-2-batches.aria.yml</code>。

### 仍存在的 16 条

- P2-01：口号每次新建会话或刷新都换一句。证据：<code>P2-01-after-reload.png</code>、<code>P1-01-P2-01-home.aria.yml</code>。
- P2-02：「显示代码工作视图」和「上传 Session Log」默认都是开。证据：<code>P2-02-settings-general.png</code>、<code>P2-02-P2-12-settings.aria.yml</code>。
- P2-03：「复制会话ID」「对话/轨迹」「1 轮 1 步」「上下文已用 0%」「已注入上下文」都还在。证据：<code>P0-01c-error-detail.aria.yml</code>。
- P2-04：不可用功能仍是直接隐藏，与 P1-07 同源。证据：<code>P1-07a-new-session-nemotron-chips.aria.yml</code>。
- P2-05：「清晰度」下拉只有「标准」。证据：<code>P2-05-quality-menu.png</code>、<code>P1-08b-P2-05-menus.aria.txt</code>。
- P2-06：生图历史仍显示上千字的模板内部提示词。证据：<code>P2-06-gen-history.png</code> / <code>.aria.yml</code>。
- P2-07：下载按钮不悬停时看不见；原图预览只有图和关闭。证据：<code>P2-07a-gen-session-no-hover.png</code>、<code>P2-07b-gen-hover.png</code>、<code>P2-07c-preview.aria.yml</code>。
- P2-08：模板第一项仍是「QA-256-自存 我的模板」，属测环数据。证据：<code>P1-08a-P2-08-image-mode.aria.yml</code>。
- P2-09：「下载 Session 日志」「在应用中打开」文案没变。证据：<code>P2-09-more-actions.png</code> / <code>.aria.yml</code>。
- P2-10：视频反推的来源浮层仍压住占位文字；视频生成仍有两个模板控件，「更多」被挤到第二行。证据：<code>P2-10a-video-reverse.png</code> / <code>.aria.txt</code>、<code>P2-10b-video-gen.png</code> / <code>.aria.yml</code>。
- P2-11：「执行位置：新建会话并复用」「关联工作区：reference」。证据：<code>P2-11-automation-form.png</code> / <code>.aria.yml</code>。
- P2-12：开发者项都还在。子项「插件页约 5 秒全灰的读取态」本次 0.8 秒内未复现，可能是服务已预热，不能据此判已修复，本条仍按开发项未收起判「仍存在」。证据：<code>P2-12b-plugins.aria.yml</code>、<code>P2-12a-plugins-loading-0.8s.png</code>、<code>P2-02-P2-12-settings.aria.yml</code>。
- P2-16：「全部」按钮和「全部品类」下拉并存；异动类型下拉默认项仍叫「筛选」。证据：<code>P2-16-category-dropdown.png</code>、<code>P1-18-P1-19-P2-16-report-list.aria.yml</code>。
- P2-17：1280 宽打开报告后，对话栏被挤窄，三个芯片又只剩无字图标。证据：<code>P1-18a-P2-17-report-list.png</code>。
- P2-18：检查项名称仍像内部规则名，没有说明；入口仍带「实验」角标、藏在「更多」里。证据：<code>P1-21g-report-all-expanded.png</code>、<code>P1-04b-input-more.png</code>。
- P2-19：检测完成约 5 分钟并刷新后，标题旁仍是「1 个后台任务」；浮层显示已结束，但角标不消失。证据：<code>P2-19a-bg-task-popover.png</code>、<code>P2-19c-after-5min-reload.png</code> / <code>.aria.yml</code>。
