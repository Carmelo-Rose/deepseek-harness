# UX 走查 26 张卡拆 PR 方案

- 生成时间：2026-11-14 太平洋时间
- 基线：`main` = `b8657ad3747db12f41fc8ec025d3959c9ec3b63b`（提交于 2026-11-14 07:45 太平洋时间，标题「会话默认避开免费池，失败时用中文换模型或恢复 (#280)」），已含 #280、#283、#284
- 本地只读副本：`/workspace/ux26/repo`
- 26 张卡全部从 Notion 读到，没有读不到的。卡面原文汇总在 `/workspace/ux26/cards.md`；P2 汇总卡的全文补在文件末尾。
- 说明：这些卡都没有单独的「验收标准」小节。每组任务说明里以卡上的「你要做」「建议改法」以及 e8cf1cc9 复测记录作为验收依据。

## 分组表

| 组 | 名称 | 卡 | 主要包和文件 | 性质 | 档位 |
|---|---|---|---|---|---|
| G1 | 输入区芯片、窄屏布局、不可用功能提示 | P1-03、P1-07、P1-10；P2 汇总中的 P2-04、P2-05、P2-10、P2-17（芯片部分） | `ui-primitives/ModeChip.module.css`、`ui-conversation/skeleton/{tool-shortcuts-layout.ts,ComposerTools*,InputBar.module.css}`、`ui-image2/Image2Chip.tsx`、`ui-video-to-prompt`、`ui-generate-video` | 纯前端布局；P1-07 要定位插件或 slot 按模型卸载芯片的那一层 | high |
| G2 | 生图结果与失败提示 | 租户生图无任务卡、无进度、无报错；P2 汇总中的 P2-06、P2-07 | `media/image2-mode/src/index.ts`（generate 失败路径）、`ui-image2/{composer.ts 失败路径,GenerateImageRow*,Image2History*,Image2JobNode*}` | 前端 + 后端（持久失败记录 + 日志）。缺配置的根因归运维，运维已查明 | high |
| G3 | 素材入口、新建会话与会话链接 | P1-11、P1-12、P1-13、P1-14 | `ui-conversation/{stores.ts,draft.ts,input/facade.ts,composer/*}`、`ui-workspace`、`ui-layout`、`apps/web` 路由（新增）、`ui-image-to-prompt`、`ui-script-cut/Intake.tsx`、`ui-inventory-reconciliation/src/client/*`、`ui-image2/param-persistence.ts`（新增） | 前端架构：客户端目前完全没有 URL 路由 | xhigh |
| G4 | 去 logo 全链路 | P1-15、P1-16、P1-17、N1（预览、下载、对比）、N5（互链）、N4（同名会话）、N2（语言）、N3（口径）；P2 汇总中 P2-13、P2-14、P2-15 的残留 | `media/product-pipeline/src/{logo-removal.ts,logo-removal-publication.ts,logo-page.ts,types.ts,index.ts}`、`media/ui-product-pipeline/src/client/{LogoResultCard*,logo-entry.ts,logo-status.ts,logo-result-definition.ts,locales.ts}` | 前端 + 后端（图片读取接口、事件类型、独立页） | high |
| G5 | 罗盘报告 | P1-18、P1-19、P1-20；P2 汇总中的 P2-16 | `experimental/ui-luopan-report/src/client/*`（`tool-luopan` 只读） | 纯前端；P1-20 要用现有的上下文注入点 | medium |
| G6 | 商品违禁检测 | P1-21；P2 汇总中的 P2-18、P2-19 | `media/product-compliance/src/*`、`media/ui-product-compliance/src/client/*`，可能涉及 `client/ui-jobs` | 前端 + 后端计数口径；P2-19 要查任务结束状态 | medium |
| G7 | 菜单命名、「/」指令、会话列表与开发者信息 | P1-02、P1-04、P1-05、P1-06、@「对话」候选露 ID 和路径；P2 汇总中的 P2-02、P2-03、P2-09、P2-11、P2-12 | `ui-sidebar/locales`、`ui-conversation/locales`（只改 `input.moreTools`）、`ui-reference/index.ts`、`context/session-reference`、`image2-mode`（只动标题）、`ui-commands`、`ui-input-trigger`、`ui-agent-preset/locales`、`session-log-export`、`ui-open-in-app`、`ui-schedule`、`ui-plugin-manager` | 以文案为主；「客户版隐藏」等 Jalen 定 | medium |

每组可直接贴给 Cloud Agent 的任务说明：`/workspace/ux26/group-1.md` 到 `/workspace/ux26/group-7.md`，分别对应 G1 到 G7。

### 26 张卡归属核对

P1-02→G7，P1-03→G1，P1-04→G7，P1-05→G7（库存核对命名在 G3，去 logo 命名在 G4），P1-06→G7，P1-07→G1，P1-10→G1，P1-11→G3，P1-12→G3，P1-13→G3，P1-14→G3，P1-15→G4，P1-16→G4，P1-17→G4，P1-18→G5，P1-19→G5，P1-20→G5，P1-21→G6，去 logo 预览、下载、对比（N1）→G4，@「对话」候选→G7，租户生图无提示→G2，P2 互链（N5）→G4，P2 同名会话（N4）→G4，P2 独立页语言（N2）→G4，P2 口径不一致（N3）→G4。

P2 汇总卡（19 条）按条拆分：
- P2-02、P2-03、P2-09、P2-11、P2-12→G7
- P2-04、P2-05、P2-10、P2-17→G1
- P2-06、P2-07→G2
- P2-13、P2-14、P2-15→G4（e8cf1cc9 复测已「有变化」，只处理残留）
- P2-16→G5
- P2-18、P2-19→G6
- **P2-01**（首页大标题口号）：首页大标题和 Hero 区由 #279 改动（`HeroShell.module.css`、`ConversationContent.tsx`），按「不碰 #279 范围」暂不派，建议并入 #279 后续或等风格方向定了再做。**需要开发经理确认。**
- **P2-08**（模板列表里的测试数据「QA-256-自存」）：卡上写明「是测环数据，不是产品缺陷」，属于清理测环数据，建议交测试或运维，不派代码。

## 共享文件与冲突控制

| 共享文件 | 会改它的组和 PR | 处理方式 |
|---|---|---|
| `packages/client/ui-conversation/src/client/locales.ts` | G7（只改 `input.moreTools`）、#279；G1 只有在必要时才改 | 只改各自的 key，新 key 追加在块尾；后合的那个 rebase，冲突是纯文本冲突 |
| `packages/client/ui-conversation/src/client/skeleton/InputBar.module.css` | G1、#279 | G1 尽量把改动放在 `ModeChip.module.css` 和 `ComposerTools.module.css` 里，InputBar 只做最小改动 |
| `packages/client/ui-image2/src/client/locales.ts` | G1、G2、#279 | 同上：只追加新 key，各改各的 |
| `packages/client/ui-image2/src/client/composer.ts` | G2（失败路径）、#279 | G2 只动失败路径；G3 不动这个文件，新建 `param-persistence.ts` |
| `packages/media/image2-mode/src/index.ts` | G2（generate 失败路径，约第 874 行起）、G7（标题前缀，第 120 行和约第 1854 行） | 改的区段不重叠，git 一般能自动合并；后合的 rebase |
| `packages/client/ui-inventory-reconciliation` | G3（`src/client/*`）、G7（只改 `src/index.ts` 第 23 行的描述） | 文件不重叠 |
| `ui-conversation/src/client/composer/send-hold.ts`（#279 新增） | G3 的 P1-13 想复用 | #279 已合就复用；没合就在芯片内做最小实现，不另建同职责的通用模块 |

建议合并顺序：G4、G5、G6 与其他组没有文件交集，随时可合。G7 改动最轻，先合；然后是 G1 → G2 → G3。G3 最好排在 #279 之后，或者 #279 的去留定了之后再合。

## 需 Jalen 定的口径（不自己拍板）

1. **「客户版」怎么判定，开发向内容怎么收**（P1-02、P1-06、P2-02、P2-03、P2-12）：是按网关 member 角色隐藏（已有 `member-general-lock`），在 BC 网关 `features.yaml` 里按角色关掉，还是 dsh 自己加一个开关？隐藏哪些：PTC、极简、创造模式，dsh-doc、office-* 和权限类指令，会话 ID、轨迹、轮次和上下文统计，设置里的 Agent 预设、内置插件和配置文件。
2. **P1-02**：非标准模式是直接隐藏，还是改名为「日常助手 / 批量处理」这类业务名？
3. **P2-02**：「上传 Session Log」默认关，或改成首次使用时询问。这涉及数据和隐私口径。「显示代码工作视图」对客户默认关，也要一起定。
4. **去 logo 独立页去留**（N5，卡上写明「需要产品确认」）：保留的话，主界面「更多」里要不要加入口、叫什么（P1-16 建议叫「批量去 logo（高级）」）？
5. **去 logo 补救方式**（N1、P1-17）：要不要恢复手动调框和前后对比的交互，还是只提供「单张重新提交 / 下载原图」？成品要不要恢复「送去图片生成」（P2-14）？
6. **P1-11 会话链接的分享范围**：只在本人浏览器里当深链接用，还是要支持发给同事打开（涉及租户和账号权限）？
7. **P1-07、P2-04 不可用功能**：没加载或没授权的功能（比如按角色关掉的）也要显示成置灰项「未开启，请联系管理员」吗？还是只对「已加载但当前模型不支持」的功能置灰？
8. **P2-10**：视频生成的「通用」和「镜头示意」两个模板选择要不要合并成一个？
9. **P2-17**：打开罗盘报告时，改成默认全屏或独立页、对话栏折叠成浮动输入框吗？
10. **P2-18**：违禁检测去掉「实验」角标、改为常驻入口的时机。
11. **P1-19 数据口径**：「支付金额」的统计周期以哪个字段为准？异动明细和榜单快照里同一商品价格、升幅、名称对不上，是数据问题要修，还是只加口径说明？卡上写「可能和夹具数据有关」。
12. **P2-01**：首页大标题是否并入 #279 或风格方向一起定（见上）。

## 需问原型的文案点

- P1-04：「插件市场」「更多工具」。卡上「你要做」已写明，可以直接用；输入区按钮要不要保留数量（「更多工具 3」）需要确认。
- P1-05：工作区目录名（如 reference）的中文显示名规则和默认名「我的工作区」；生图会话标题的格式（「模板名或提示词前几字 · MMDD HH:mm」）。
- P1-06：goal、plan、compact、permission、inventory-reconciliation 等指令的中文名和中文说明。
- P1-12：库存核对说明卡的内容（需要哪几张表、哪些列、示例截图），模板文件名；会话名用「库存核对-文件名」。
- P1-13：素材卡的按钮文案「上传图片」「选择视频」。
- P1-15、N1：失败原因的中文对照表（logo 位置不确定、纹理背景需要高级修复、服务未开启等）；补救入口的文案。
- N4、P2-15：去 logo 会话名格式「去 logo · 文件夹名 · N 张」。
- P1-19：图例文案，「批次冻结」的替代说法，两个视图的口径说明句。
- P1-20：追问的预填句和 2–4 个快捷选项。
- P1-21：未绑定商品表格时的一句话，以及「去绑定」入口放在哪里（现有 `MasterPicker` 能否从报告里打开）。
- P2-09：「导出对话记录」，「在应用中打开」改成什么。
- P2-11：「运行结果放在：同一个对话里 / 每次新开对话」。
- P2-18：每个检查项的一行说明。
- 租户生图失败卡：失败文案和「没有扣费」的说法。

## 不归代码的部分

- 租户生图：29090 缺生图接口地址的配置由运维处理，运维 05:42 已查明根因。代码侧只做 G2 里的持久报错和日志。
- P1-18：测环商品图是假地址，属数据限制，代码侧只做占位兜底。
- P2-08：测环测试模板数据的清理。
- 开发经理已排除的 6 张（P1-01、P1-09、首页任务卡行为不一致、P1-08、MINISO、logoOutputDir UUID）不在本方案内。

## 卡读取情况

26 张都读到了。P2 汇总卡第一次读取时，工具输出被截断。我改从原始返回文件重新解析，已经读全 19 条和 e8cf1cc9 复测段。
