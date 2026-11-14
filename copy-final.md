状态：原型定稿（文案口径），2026-11-14

# UX 26 卡文案定稿（交高开续派）

- 卡片来源：Notion 调度看板（https://app.notion.com/p/0174de969cf74e2f9c204d87338831f6）下的 UX 走查卡，每节附卡片链接；本地汇总 `/workspace/ux26/cards.md`、`/workspace/ux26/p2full.md`（11-14 08:12 PST 读取）；拆单方案 `/workspace/ux26/plan.md`、`group-1..7.md`。
- 代码依据：main `b8657ad3`（11-14 07:45 PST，已含 #280/#283/#284），本地只读副本 `/workspace/ux26/repo`。下文路径都相对仓库根目录。
- 统一写法：会话名分隔符用「 · 」，跟现有违禁检测会话名「检测 · {商品} 等 N 个商品」（`packages/media/product-compliance/src/index.ts:177`）保持一致；「去 logo」中间留空格，跟芯片名「批量去 logo」一致。
- 标「待 Jalen」的条目：先按「暂用」的写法做，等开发经理问过 Jalen 后可能调整。

---

## P1-04 输入区「更多」改名
卡片：https://app.notion.com/p/4184b730c82381ec9bb5c2bed84138ba

**结论：不保留数量。**
- 输入区按钮：`更多工具`
- 侧栏按钮：`插件市场`（按卡面「你要做」）

依据：
- 输入区按钮实际读的 key 是 `packages/client/ui-conversation/src/client/locales.ts` 里的 `'shortcuts.more': '更多'`（在 `skeleton/ComposerTools.tsx:84` 渲染），本来就不带数量。
- `'input.moreTools': '更多 {count}'` 在代码里没有任何地方用到。G7 任务说明让改 `input.moreTools`，这个指向是错的，应改为 `shortcuts.more`，同时把测试 `tests/composer-tools.client.spec.tsx` 里用这个名字的断言一起更新。
- 「更多工具」在右侧栏 `ui-sidebar-right` 已有用法（`'tab.guide.more': '更多工具'`），两处叫法一致。
- 侧栏按钮的 key 是 `packages/client/ui-sidebar/src/client/locales.ts` 的 `'panels.more'`。

## P1-05 工作区名、生图会话标题
卡片：https://app.notion.com/p/4184b730c82381178a31c715ebb09101

**工作区名：不用「我的工作区」，沿用代码里已有的「默认工作区」。**
- 显示规则：系统首次自动建的工作区（目录名 `default-workspace`）显示为 `默认工作区`。用户自己添加的文件夹显示工作区名称（默认取文件夹名），不做自动翻译，可以用现有的「重命名工作区」改名。
- 依据：
  - `packages/api/workspace-controller/src/default-workspace.ts` 里的 `workspaceDisplayTitle`，配合 `packages/client/locale/src/locales/zh.ts` 的 `'workspace.defaultName': '默认工作区'`。
  - 自动化任务表单也用「默认工作区」（`ui-schedule` 的 `host.defaultProject`）。再引入「我的工作区」就会出现两个叫法。
  - 「reference」是测环里手动添加的文件夹名，不是系统默认名。
  - 需要高开顺手核对：侧栏树（`ui-workspace/src/client/tree.ts`）的工作区标题有没有经过 `workspaceDisplayTitle`。没有的话要补上。

**生图会话标题：是。** 格式：
- 有模板：`{模板名} · {MMDD HH:mm}`，例如 `白底主图 · 1114 15:30`
- 没模板：`{用户输入前 12 个字}… · {MMDD HH:mm}`（12 个字以内不加「…」，换行和空白合成一个空格）
- 两者都取不到：`生成图片 · {MMDD HH:mm}`

说明：
- 提示词只取用户自己输入的那句（`startJob` 的 `input.prompt`），不取拼了模板的 `generationPrompt`。
- 时间用北京时间，跟罗盘报告的写法一致。
- 依据：`packages/media/image2-mode/src/index.ts:120` 的 `IMAGE2_TITLE_PREFIX = '生成图片-'`，以及第 1859 行的 `titleSessionIfUntitled`。只给没有标题的会话命名，用户改过的名字不覆盖，这个现有行为保持不变。

## P1-06 「/」指令和技能清单（中文名 + 一句说明）
卡片：https://app.notion.com/p/4184b730c823816d8213d7829c5b8518

依据：
- 指令注册：`commands.register`，位于 `packages/{goal/command-goal,plan/plan-mode,feedback/command-feedback,compaction/command-compact,interaction/permission-presets,session-query/session-log-export}/src/index.ts`、`packages/client/ui-inventory-reconciliation/src/index.ts`，以及客户端的 `ui-conversation/src/client/apply.ts`（file）和 `ui-model-selection/src/client/index.ts`（model）。
- 技能：仓库里全部的 `SKILL.md`。
- 测环里实际看到的列表：`/workspace/dsh-ux-walk-20261113/shots-retest-e8cf1cc9/P1-06-slash-list.aria.yml`。
- 内置指令现在已经有中文名，在 `packages/client/ui-commands/src/client/locales.ts`。下表是在它的基础上改成运营能看懂的说法；改动只放在「/」列表的展示层，不改给模型看的英文 description。

| 代码名 | 中文名（定稿） | 一句说明（定稿） | 改哪里 |
|---|---|---|---|
| file | 文件 | 从电脑选文件加到对话里 | `ui-conversation` `input.file` 已有名称，补一句说明 |
| goal | 目标 | 给要做很久的事定个目标，随时查看进度 | `ui-commands` `description.goal` |
| plan | 计划 | 先列出步骤给你确认，再开始做 | `description.plan` |
| feedback | 反馈 | 把这次对话遇到的问题告诉我们 | `description.feedback` |
| compact | 压缩 | 把前面的对话压成摘要，腾出空间继续聊 | `description.compact` |
| permission | 权限 | 设置哪些操作要先问过你 | `description.permission`（客户版是否隐藏：待 Jalen） |
| model | 模型 | 选择这次对话用的模型 | `ui-model-selection` `command.description` |
| export | 导出对话记录 | 把这次对话打包成 ZIP 下载 | `label.export`、`description.export`，跟 P2-09 一致 |
| inventory-reconciliation | 库存核对 | 从「更多工具 → 库存核对」选择工作簿 | 结论见下 |
| script-cut（技能） | 按文案挑动作 | 按文案从长素材里挑动作剪成参考视频，也能做口播去停顿 | 技能展示层；名称跟芯片 `ui-script-cut` `label` 一致 |
| office（技能） | 办公文件 | 新建或修改 Word、Excel、PPT，查看 PDF | 技能展示层 |
| office-docx（技能） | Word 文档 | 新建、查看、修改 Word 文档 | 同上 |
| office-xlsx（技能） | Excel 表格 | 新建、查看、修改 Excel 表格和公式 | 同上 |
| office-pptx（技能） | PPT 演示 | 新建、查看、修改 PPT | 同上 |
| dsh-doc（技能） | 使用说明 | 查询本产品的功能和设置怎么用 | 客户版是否隐藏：待 Jalen |
| diagnose-windows-sandbox-acl（技能，仅 Windows 主机） | Windows 权限诊断 | 排查 Windows 上的文件权限问题 | 客户版是否隐藏：待 Jalen |

- **inventory-reconciliation 结论：不在「/」列表里显示。** 它是库存核对芯片在后台写记录用的指令，手动输入只会报错（`index.ts:27` 的英文报错 `Choose a workbook using the Inventory reconciliation shortcut.`）。如果暂时隐藏不了，就用上表的名称和说明，同时把这句英文报错换成现有中文 `'error.commandInput': '请从库存核对入口选择工作簿'`。这一点跟「客户版」口径无关。
- 现在每行右侧灰字显示的是英文指令名（goal、plan 等）。中文别名已经存在（`builtinCommandTokens.zh`：目标、计划、反馈、压缩、权限、导出），中文界面下灰字改显示中文别名。注意 export 的别名是「导出」，名称是「导出对话记录」，两者不冲突。
- 上表以外的技能（用户自己加的、插件带的）：没有中文展示名时，显示技能名，说明只取第一句，最多 40 个字，不显示整段英文。
- 暂用（待 Jalen）：dsh-doc、office-*、权限、Windows 诊断要不要对客户隐藏，取决于「客户版」怎么判定，先只换中文、不隐藏。

## P1-12 库存核对说明卡
卡片：https://app.notion.com/p/4184b730c823814b905bfdcf7f4112a1

**会话名：是，改用文件名。** 格式：
- 单份：`库存核对 · {文件名，去掉 .xlsx}`
- 多份：`库存核对 · {第一份文件名} 等 {N} 份`
- 核对失败也照样命名。现在只有成功时才命名（`库存核对-MMDD`），失败的会话会显示「未命名」。
- 依据：`packages/client/ui-inventory-reconciliation/src/index.ts:30-36`。

**说明卡（点「库存核对」先出这张，可以直接贴）：**
- 标题：`库存核对`
- 第一行：`上传库存工作簿（.xlsx），在本页算出各项目之间的往来和待核差额，结果可以下载。`
- `必须有两张工作表：「进货表」「出库表」`
- `可选：「期初库存」（格式同进货表）、「单价表」（用来算金额）`
- `进货表、出库表、期初库存的第 1 行表头，名称和顺序要一致：`
  `款式编码｜商品编码｜商品名称｜颜色及规格｜1.包罗｜2.名创｜3.皮尔卡丹｜4.IT｜5.马克华菲｜总计`
  `（「商品名称」和「颜色及规格」可以对调）`
- `单价表：B 列「商品编码」，E 列「单价」`
- `数量填整数或留空；同一商品编码只能对应一个款式编码`
- `单份不超过 12 MB，每张表不超过 2.5 万行，一次最多 10 份`
- 按钮：`下载模板`、`选择库存工作簿`（第二个沿用现有 key `select`）
- 模板文件名：`库存核对模板.xlsx`

**示例截图**：用模板里「进货表」前 3 行做截图，内容如下（数据是编的，只用来示意）：

| 款式编码 | 商品编码 | 商品名称 | 颜色及规格 | 1.包罗 | 2.名创 | 3.皮尔卡丹 | 4.IT | 5.马克华菲 | 总计 |
|---|---|---|---|---|---|---|---|---|---|
| A001 | 6900000000011 | 冰丝防晒帽 | 黑色/均码 | 10 | 0 | 5 | 0 | 0 | 15 |
| A001 | 6900000000028 | 冰丝防晒帽 | 白色/均码 | 0 | 8 | 0 | 0 | 2 | 10 |

依据：
- 表名：`ui-inventory-reconciliation/src/client/workbook.ts` 第 6–8 行（进货表、出库表、期初库存、单价表）。
- 列名：第 93 行，以及 `reconcile.ts` 第 4–10 行的 `PROJECTS`。
- 单价表的列：第 123–124 行。
- 上限：`src/config.ts` 默认值（12 MB、25,000 行、10 份），可以按部署改；说明卡里的数字要读实际配置，不要写死。
- 报错文案已经是中文（`locales.ts` 的 `error.*`），不用改。

**注意（待 Jalen）**：表头里的 5 个项目名（包罗、名创、皮尔卡丹、IT、马克华菲）是写死在代码里的，不是通用模板。所有租户都能看到「库存核对」并下载这份模板合不合适，属于租户口径，原型不替 Jalen 定。暂用：照代码写。

## P1-13 素材卡按钮
卡片：https://app.notion.com/p/4184b730c82381a29b28fc7c36071bb8

**结论：是。**
- 图片反推：按钮 `上传图片`；没选图时，按钮旁提示 `先上传一张图片`
- 口播去停顿：按钮 `选择视频`；没选视频时，按钮旁提示沿用现有的 `请先选择一条视频`
- 素材没选时发送按钮置灰，悬停提示跟上面的提示一致

依据：
- 「上传图片」已在 `ui-image2` 使用（`'subject.panel.upload'`）。
- 「请先选择一条视频」是 `packages/media/ui-script-cut/src/client/locales.ts` 里现有的 `upload` key。
- 图片反推的文案在 `packages/media/ui-image-to-prompt/src/client/locales.ts`。

## P1-15、N1 去 logo 失败原因对照和补救入口
卡片：P1-15 https://app.notion.com/p/4184b730c82381a0b01de94152add429 ；N1 https://app.notion.com/p/4184b730c82381b5a729efeb59151447

依据：
- 单张失败原因写在 `item.error` 里，是一段字符串，不是错误码。它经 `packages/media/product-pipeline/src/logo-removal.ts:666` 的 `safeReason` 收口后才存下来。
- 下表左列是 `item.error` 可能出现的全部原文，来自 `logo-removal.ts`、`logo-pixels.ts`、`comfyui.ts` 里所有会走到 `runOne` 的 throw。
- 前端按「包含」去匹配，命中就显示右列的中文。建议后端顺手给每张图加一个稳定的 `errorCode`，前端改按 code 对照。是否加由高开决定。

**单张失败原因（结果卡、独立页逐张显示）：**

| `item.error` 原文（包含） | 中文（定稿） |
|---|---|
| `logo location is uncertain` | 没认准 logo 位置，这张没改，原图已保留 |
| `logo box is missing` | 没找到 logo 位置，这张没改，原图已保留 |
| `logo red remains inside the box` | logo 没去干净，已保留原图 |
| `ComfyUI is not configured`（`safeReason` 已把 comfyUrl、workflowsDir 未配置都归到这一句） | 这张背景有花纹，需要高级修复服务，当前未开启，请联系管理员 |
| `ComfyUI workflow … is missing at …`、`workflow placeholder … has no value` | 高级修复服务配置不完整，请联系管理员 |
| `ComfyUI job timed out` | 高级修复服务超时，请稍后单张重试 |
| 其余 `ComfyUI …`（upload/download/queue/history 失败、rejected、no prompt ID、unreadable）以及 `logo inpaint returned no image` | 高级修复服务没有完成这张，请稍后单张重试 |
| `accepts PNG and JPEG only`、`could not read the image size`、`raster is shorter than its size` | 图片读不出来，请换成 JPG 或 PNG 原图再试 |
| `inpaint returned a different crop size`、`inpaint changed the crop size` | 修复结果尺寸不对，已保留原图，请单张重试 |
| `Could not export image`（`export-failed`） | 成品没能保存，请联系管理员 |
| `logo removal failed`（兜底）或其他没匹配上的 | 这张没处理成功，原图已保留，请单张重试 |

> 风险：`comfyui.ts:161` 的报错原文会带服务器上的 workflow 文件路径（`… is missing at ${filePath}`），而 `safeReason` 会把以 `product-pipeline:` 开头的第一行原样存进 `batch.json`。界面上必须按上表替换，不能显示原文。建议后端也在 `safeReason` 里把这一条收口。

**整批请求失败（前端 `logo-entry.ts` 里的 `logo.failed` 原因，按 `error.code`）：**

| code | 中文（定稿） |
|---|---|
| `too-many-images` | 图片超过 {limit} 张，请拆成多批再发送（沿用现有 `logo.tooMany`） |
| `too-large` | 文件太大，请拆小后再发送 |
| `duplicate-file` | 这批里有同名图片，请改名后再发送 |
| `already-submitted` | 这批已经提交过了 |
| `needs-confirm` | 没认准 logo 位置，这张不能重试 |
| `not-found` | 找不到这批图片，请重新发送 |
| `not-ready` | 这批还没准备好，请稍后再看 |
| `stopping` | 服务正在重启，请稍后再试 |
| `storage-failed`、`host-failed` | 去 logo 服务出错了，请联系管理员 |
| `invalid-request` | 请求有误，请重新选择文件夹再发送 |

**结果卡文案（替换掉服务器路径）：**
- 计数：`成功 {done} 张 · 未完成 {failed} 张`，有无需处理的图时再加 ` · 无 logo {skipped} 张`（skipped = 判定为无 logo、原样导出的图）
- 删除：`logo.saved`（「已保存到 {path}」）和 `logo.copyPath`（「复制路径」）
- 改成：`下载全部成品`（单张用 `下载`）；对比的两张图标注 `处理前` / `处理后`
- 未完成列表的标题：`未完成的图片`，每行写成 `{文件名}：{上表中文原因}`

**补救入口（按钮文案）：**
- `单张重试`：后端已有 `op=retry`，只对失败的图有效（判定为「位置不确定」的图会被后端拒绝，不显示这个按钮）
- `下载原图`：后端已有 `op=file&kind=original`
- 位置不确定的图：只给 `下载原图`，并加一句 `没认准 logo 位置，可以下载原图自己处理`

**待 Jalen：**
- 要不要恢复手动调框和前后对比的交互（plan「需 Jalen 定」第 5 条）。暂用：不做调框，只给「单张重试 / 下载原图」。
- 成品要不要恢复「送去图片生成」（P2-14）。后端 `op=image2` 还在。暂用：不加按钮。
- 独立页去留（N5）决定了结果卡上要不要放「在独立页查看」的链接。暂用：不放。

## N4、P2-15 去 logo 会话名
卡片：N4 https://app.notion.com/p/4184b730c8238126b21ef86b8701d61a ；P2-15 见 P2 汇总卡 https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

**结论：是。** 格式：
- 单个文件夹：`去 logo · {文件夹名} · {N} 张`
- 多个文件夹：`去 logo · {第一个文件夹名} 等 {M} 个文件夹 · {N} 张`
- 取不到文件夹名（拖进来的是散图）：`去 logo · {MMDD HH:mm} · {N} 张`

依据：
- 现在的 key 是 `packages/media/ui-product-pipeline/src/client/locales.ts:198` 的 `'logo.sessionTitle': '去logo-{date}'`，在 `logo-entry.ts:89` 改名。
- N 取实际进入批次的图片张数（不算被忽略的非图片文件）。

## P1-19 罗盘报告图例和口径
卡片：https://app.notion.com/p/4184b730c823814caf50f4c54484f7bd

依据：
- 前端：`packages/experimental/ui-luopan-report/src/client/locales.ts`、`ReportPanel.tsx:413` 的 `movementOf`。
- 数据：`packages/experimental/tool-luopan/src/db.ts`。异动的 `rankDelta = rankPrevious - rankCurrent`；快照的 `annotateAdjacentRanks` 跟同一榜单上一轮比；异动的价格先取详情页价格；快照的价格是榜单上的价格区间；支付金额是平台给的档位。

**图例（报告顶部一行小字，或「?」浮层）：**
- `↑190：比上一轮上升 190 名`
- `#200 → #10：上一轮第 200 名，这一轮第 10 名`
- `新进榜：上一轮不在榜上`；`持平：名次没变`
- `支付金额、点击、订单：平台只给区间，不是精确数`

**「批次冻结」的替代说法：**
- `frozen: '批次冻结 · {time} · 北京时间'` 改成 `数据截至 {time}（北京时间）`

**两个视图各一句口径说明（放在视图切换旁边）：**
- 异动明细：`这一轮名次明显上升（50 名以上）或新进榜的商品，跟采集时的上一轮比；价格优先取商品详情页`
- 榜单快照：`所选这一轮榜单上的全部商品，名次跟同一榜单的上一轮比；价格是榜单显示的区间`

**缺商品名时：**
- `未知商品（ID 末 4 位 {last4}）`，替代 `factsOf` 里直接显示 `productId` 的做法

**待 Jalen：**
- 「支付金额」的统计周期（近 1 天、7 天还是 30 天）在数据里没有字段，代码查不到，plan「需 Jalen 定」第 11 条。暂用：只写「平台给出的区间」，不写周期。
- 同一商品在两个视图里价格、升幅、名称对不上，是数据要修还是只加口径说明，也在第 11 条里。暂用：只加上面两句口径。

## P1-20 追问报告
卡片：https://app.notion.com/p/4184b730c823815eb384fc13b7cbe9c3

**输入框预填（只放这一句）：**
- `帮我挑出这份报告里最值得关注的 5 个商品`

**快捷选项（4 个，点了直接替换预填句）：**
1. `最值得关注的 5 个商品`，填入：`帮我挑出这份报告里最值得关注的 5 个商品`
2. `新进榜的商品`，填入：`这份报告里新进榜的商品有哪些值得跟进？`
3. `名次涨得最快的`，填入：`这份报告里名次涨得最快的 10 个商品是哪些？`
4. `哪个类目异动最多`，填入：`这份报告里哪个类目的异动最多？列出前 3 个。`

说明：
- 现有的 `prompt` 外壳（reportId、工具调用要求）、`format.list`、`format.rules` 改成后台拼接，不在输入框里出现。
- 选项都只问数据能回答的事，不问「为什么上升」。原因是现有规则写明「不要断言名次变化的原因」。
- 依据：`ui-luopan-report/src/client/locales.ts` 里的 `prompt`、`reportQuestion`、`format.*`。

## P1-21 违禁检测没有商品表格
卡片：https://app.notion.com/p/4184b730c823811dbbd5e2a054d29af9

**数字对不上的原因：**
- 摘要按「检查项分组」计数，3 组都依赖表格：商品编码（对照名创货号）、运营上架确认、商品成分与尺寸（对照表格）。
- 展开后却按「规则」列出 5 条：master-source、master-code、master-approval、master-composition、master-size。
- 定稿：摘要和展开都按分组计，就是 3 项。依据：`packages/media/product-compliance/src/presentation.ts:22-37`、`master-evaluate.ts:224` 的 `unavailable()`。

**没有商品表格时，整组折叠成一句（定稿）：**
- `没有可用的商品表格，商品编码、运营上架确认、成分与尺寸 3 项未核对。需要核对请联系管理员配置商品表格。`
- 这一组下面原来的「重试」改成 `重新读取表格`（现有 key `masterReload`）

**「去绑定」入口：不放。**
- 商品表格是管理员在服务端配置的（`product-compliance/src/config.ts` 的 `masterWorkbookPath`、`masterSheetName` 默认是 `2026秋冬款`），客户在界面上没法绑定。放「去绑定」会是一个点了也做不成的按钮。
- 现有的 `MasterPicker`（「选择表格商品」）用于表格能读、但没对上商品的情况，入口保持在「表格商品匹配」这一行，不变。

**待 Jalen：**
- 这组检查用的是名创货号、聚水潭名称、名创规则。没有这张表的租户，要不要整组不显示，属于租户口径。暂用：显示上面那句折叠说明。

## P2-09 会话「更多操作」菜单
卡片：P2 汇总卡 https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

**定稿：**
- `下载 Session 日志` 改成 `导出对话记录`
- `在应用中打开` 改成 `用本机应用打开`（子菜单还是各个应用名）
- 顺带：`复制会话为 Markdown` 改成 `复制对话内容`；导出弹窗里的「Session」统一换成「对话」
  - `正在导出对话记录`
  - `正在打包这次对话和附件`
  - `已开始下载`
  - `导出失败，请重试`
- 弹窗里删掉 `Session：{sessionId}` 这一行

依据：
- 导出功能：`packages/session-query/session-log-export/src/client/locales.ts`，导出内容是包含子会话和附件的 ZIP。
- 「在应用中打开」：`packages/client/ui-open-in-app/src/client/session-open-with.ts`。它用电脑上的应用（编辑器、文件夹、终端等）打开会话所在的文件夹。
- 这个菜单项只在有 `developerAccess`（网关业务管理员）时才出现，普通成员本来就看不到。所以按「本机」来写；客户版还要不要它，不用另外定。
- 同一个导出功能在「/」列表里也叫「导出对话记录」，见 P1-06。

## P2-11 自动化任务表单
卡片：P2 汇总卡（同上）

**结论：可以，按这个写。** 定稿（`packages/client/ui-schedule/src/client/task-manager-locales.ts`）：
- `host.target`：`执行位置` 改成 `运行结果放在`
- `host.targetNewOnce`：`新建会话并复用` 改成 `同一个对话里`
- `host.targetNewOnceHelp`：改成 `第一次运行时新建一个对话，之后都放在这里`
- `host.targetNew`：`每次新建会话` 改成 `每次新开对话`
- `host.targetNewHelp`：改成 `每次运行都单独开一个对话`
- `host.currentConversation`：`当前关联会话` 改成 `当前这个对话`（代码里还有第三个取值 `session`，一并统一）
- `host.project`：`关联工作区` 保持不变；取值按 P1-05 的规则显示（默认工作区 / 工作区名）

## P2-18 违禁检测每个检查项的一行说明
卡片：P2 汇总卡（同上）

依据：
- 检查项：`packages/media/product-compliance/src/presentation.ts:22-39` 的 `COMPLIANCE_CHECK_GROUPS`，一共 14 组，另外旧报告还有「模特审核」。
- 规则内容：`packages/media/product-compliance/src/rules.ts`。
- 表格类规则：`master-evaluate.ts`。
- 显示名：`ui-product-compliance/src/client/locales.ts` 的 `row.*`。名称不改，只新增说明 key（建议命名 `rowHint.*`）。

| 检查项（现有显示名） | 一行说明（定稿） |
|---|---|
| 日文 | 查标题、主图、SKU、详情里有没有日文假名 |
| 低俗宣传 / 代言人 | 查有没有明确的性暗示、露骨或粗俗的宣传内容 |
| 拉踩他牌 | 查有没有贬低、拉踩其他品牌的说法 |
| 商品编码（对照名创货号） | 商品页上的编码，要能在商品表格里找到对应货号 |
| 运营上架确认 | 查商品表格里这件商品是否已勾选「运营可以上架」 |
| 侵权 | 出现商标、IP 形象或代言人时，提醒核对授权资料 |
| 他牌信息 | 查有没有其他品牌的文字或 Logo（名创、MINISO 不算） |
| 主图 Logo（有 Logo、在左上角） | 每张主图都要有 Logo，而且放在左上角 |
| Logo 版本与大小 | 查有没有用旧版 Logo（带购物袋）、缺字、变形或大小不一 |
| 第三方 IP 产品 Logo | 第三方 IP 商品的主图和详情里，不能出现名创信息 |
| 商品成分与尺寸（对照表格） | 详情页写的成分和尺寸，要和商品表格一致 |
| 夸张 / 绝对化用语 | 按广告法查「最」「第一」「顶级」「全网最低」这类说法 |
| 错别字 | 查能确定写错的字，并给出正确写法 |
| 人物图（右下角 AI生成 水印） | 每张人物照片的右下角都要有「AI生成」字样 |
| 模特审核（仅旧报告） | 旧版报告里的人物使用确认，新报告不再单独检查 |

**待 Jalen：**
- 去掉「实验」角标、改成常驻入口的时机，plan「需 Jalen 定」第 10 条。暂用：保留「实验」。
- 这些规则是按名创巡查表写的（`RULES_VERSION = 'miniso-content-…'`），对其他租户适不适用属于租户口径。

## 租户生图失败卡
卡片：https://app.notion.com/p/4184b730c82381d59f2dd46527996142

**先核实「失败不扣费」：属实，有一个例外要写明。**
- 生图只按「成功出了几张」计数。`consumeEntitlements(selection, terminal.succeeded)`（`packages/media/image2-mode/src/index.ts:1072`）在 `produced <= 0` 时直接返回。单张重试只按重试成功的那一张计（第 1338 行）。
- 建卡之前就失败的（比如这次 29090 缺生图接口地址），根本没走到计数这一步。运维 05:42 也确认请求没有到供应商。
- BC 后台的用量统计也只算出图张数，没有出图的任务记为失败（`/workspace/bc-ro/frontend/src/usage.ts`，BC 只读副本是 11-10 的版本）。
- 例外：一组里部分成功时，成功的那几张照常计。

**失败卡文案（定稿）：**
- 标题：`这次没有生成成功`
- 不计费说明（单独一行）：
  - 全部失败或建卡前失败：`没有出图，不计费`
  - 部分成功：`成功的 {ok} 张正常计费，失败的 {failed} 张不计费`
- 原因（按类别）：
  - 缺配置或缺凭证：`生图服务还没配置好，请联系管理员`
  - 账号没有可用模型：`当前账号没有可用的生图模型，请联系管理员`
  - 超时：`等待太久没有结果，请重试`
  - 其他：`生图服务出错了，请稍后重试`
- 按钮：`重试`

说明：
- 刷新后失败卡要还在。文案里不出现英文原文和内部错误码。
- 「当天额度已用完」的失败，代码有意统一显示 `生成失败：服务商报错，请稍后再试`（`index.ts:349`，故意不透露额度）。新失败卡不改这条口径，额度失败照样适用「不计费」。
- 内部提醒：超时的情况下，请求可能已经到了供应商，平台侧可能产生供应商成本。但租户的计数和计费不受影响，对租户说「不计费」与代码一致。

---

## 找不到代码依据、只能按卡片建议或常识写的条目
1. P1-12 的示例截图数据是编的，只用来示意格式；模板文件 `库存核对模板.xlsx` 仓库里还没有，要新建。
2. P1-19「支付金额」的统计周期，数据里没有字段，没写，待 Jalen。
3. P1-20 的 4 个快捷选项是原型拟的。依据只有现有的 `reportQuestion` 和工具能查到的字段（名次、新进榜、类目）。
4. P1-05 的「默认工作区」能在代码里查到；但租户环境（29090）的默认工作区目录是不是 `default-workspace`，没有核实（未核实，待高开或运维核实）。
5. 租户生图失败卡里四类原因的划分，是按 G2 任务说明和 `image-generation` 的报错整理的。前端拿到的错误目前只有 `gateway/internal`，要等 G2 后端补上错误类别才能分开显示；分不开时统一显示「生图服务出错了，请稍后重试」。
