# G4 去 logo：结果卡、独立页、会话命名与口径统一

建议档位：**high**。要在后端 `product-pipeline` 加按批次读取原图和成品的接口（预览、下载、对比），还要改 `LogoRemovalPublicationItem` 这类会写进会话事件的类型（失败原因要中文化，要标出是哪一张），并同时改前端结果卡、服务端渲染的独立页 `logo-page.ts` 和会话创建逻辑。改动大，而且涉及持久化类型。

## 对应卡

1. [UX-P1] 去 logo 结果卡说法自相矛盾，失败原因英文并露出服务器路径（P1-15）：https://app.notion.com/p/4184b730c82381a0b01de94152add429
2. [UX-P1] 去 logo 独立页入口难找，看起来像开发页面（P1-16）：https://app.notion.com/p/4184b730c8238120a889d58f8495d78c
3. [UX-P1] 「调整框选」不知道怎么调，前后对比滑块没有标注（P1-17）：https://app.notion.com/p/4184b730c823812f8e05e3690da3ed27
4. [UX-P1] 去 logo 结果卡和独立页没有成品预览、下载和对比，也不说明哪张没完成（N1）：https://app.notion.com/p/4184b730c82381b5a729efeb59151447
5. [UX-P2] 去 logo 主界面和独立页之间没有互链（N5）：https://app.notion.com/p/4184b730c823817bbc64f5ca0e85a470
6. [UX-P2] 去 logo 每批新建一个会话，同名且落在未分组（N4）：https://app.notion.com/p/4184b730c8238126b21ef86b8701d61a
7. [UX-P2] 去 logo 独立页语言跟着浏览器走，不跟主界面中文设置（N2）：https://app.notion.com/p/4184b730c8238183836bd870b314b2bf
8. [UX-P2] 同一批次去 logo 结果卡和独立页口径不一致（N3）：https://app.notion.com/p/4184b730c82381fea2f5eb5c5fb9aaf0
9. P2 汇总中的 P2-13、P2-14、P2-15 已在 e8cf1cc9 上「有变化」。本组只在 PR 正文里说明它们的去向：P2-15 的残留由 N4 跟踪；P2-14 的「成品没有通往图片生成的去处」写进 Open questions。汇总卡：https://app.notion.com/p/4184b730c8238129a2caee74d80cbc06

## 当前状态（e8cf1cc9 复测，卡上原文要点）

- P1-15：「已完成 2/2」与「并非全部完成」的矛盾、英文的「ComfyUI is not configured…」都**已消失**。还剩三个问题：露出服务器绝对路径「已保存到 /home/box/…/logo-store/<批次ID>」，并带「复制路径」按钮；没有缩略图、对比和下载；没写哪一张没完成、为什么（后端 batch.json 里仍是英文 ComfyUI 报错）。
- P1-16：独立页已改成只读进度页，有「返回主页面」链接。仍存在：主界面和结果卡都没有入口，只能手敲 `/api/product-pipeline/logo-removal?batch=…`；页面显示服务器成品路径；默认显示英文。
- P1-17：调整框选和对比滑块已随改版整块删除，留下的「没法补救」由 N1 跟踪。

## 每张卡要改成什么

### P1-15 + N1 + N3 结果卡与独立页
- P1-15 你要做：「结果卡改成『成功/失败张数』；失败原因中文化；去掉服务器路径；卡内放前后对比缩略图」。
- N1 你要做：「结果卡和独立页补上成品预览、前后对比和下载；标明哪张未完成及原因；为识别错误或失败的图提供补救入口」。
- N3 你要做：「结果卡和独立页统一口径，不要同时出现『已完成 2/2』和『失败 1』」。建议统一写成「成功 x 张 / 失败 y 张」。
- 验收：
  - 结果卡和独立页用同一套计数口径「成功 x 张 / 失败 y 张」（如有跳过，加「跳过 z 张」），两处来自同一个计算函数。
  - 两处都不再出现服务器绝对路径和「复制路径」。
  - 结果卡内有每张图的缩略图，点开可以看前后对比（原图 / 去 logo 后，两端有标注），并能单张下载；另有「全部下载」（打包或逐张，按现有下载能力取保守实现）。
  - 失败或未处理的每一张写出文件名和中文原因，例如「logo 位置不确定，原图未改动」「这张是纹理背景，需要高级修复服务，当前未开启，请联系管理员」。英文 `item.error` 只进日志，不进界面。
  - 补救入口的保守做法：只给「原图已保留，可单独重新提交这一张」或「下载原图」的明确下一步，**不恢复**手动框选（是否恢复待 Jalen 定）。
- 线索：
  - 后端：`packages/media/product-pipeline/src/logo-removal.ts`（`LOGO_REMOVAL_PATH`、`item.error` 第 268、366 行附近）、`logo-removal-publication.ts`、`types.ts` 中的 `LogoRemovalPublicationItem` / `LogoRemovalPublication`（可以加 `reasonCode` 这类字段，旧事件要兼容）、`index.ts` 的下载路由。
  - 前端：`packages/media/ui-product-pipeline/src/client/LogoResultCard.tsx`（第 54、72 行的 `outputDir` 和复制路径）、`logo-status.ts`、`logo-result-definition.ts`、`locales.ts`（`logo.saved`、`logo.copyPath`、`logo.incomplete` 等）。

### N5 / P1-16 互链与入口
- N5 你要做：「若保留独立页，结果卡和主界面应提供入口；若不再需要，应明确下线」。
- 是否保留独立页待 Jalen 定。保守做法：保留独立页，结果卡加「查看处理详情」链接，独立页的「返回主页面」改成回到对应会话；主界面「更多」里不新增独立页入口（是否加待定），写进 Open questions。
- 独立页去掉服务器成品路径。

### N2 独立页语言
- 你要做：「独立页语言跟随主界面设置，刷新后保持用户刚切换的语言」。
- 验收：浏览器为 en-US、主界面为中文时，独立页默认中文；页面上切换语言后刷新，语言保持不变。
- 线索：`packages/media/product-pipeline/src/logo-page.ts` 第 114 行的 `navigator.language` 判断。改为优先读主界面的语言设置（看 `packages/client/locale/src/locale-settings.ts` 的存储方式；独立页同源时可以读同一个存储键，或由结果卡链接带 `lang` 参数），再读页面自己切换后存下的值，最后才看浏览器语言。

### N4 每批新建同名会话
- 你要做：「会话名加上可区分信息；新会话归入当前工作区；发出后侧栏立即出现」。
- 验收：
  - 会话名形如「去 logo · 文件夹名 · N 张」（P2-15 的建议），同一天多批不再同名。没有文件夹名时用「去 logo · MMDD HH:mm · N 张」。
  - 新会话落在发起时的当前工作区，不在「未分组」。
  - 发出后侧栏立即出现新会话，不用刷新。
- 线索：`packages/media/ui-product-pipeline/src/client/logo-entry.ts` 第 87–89 行的 `ctx.sessions.create({})`（没有传工作区）和 `rename(t('logo.sessionTitle', …))`，`locales.ts` 中的 `'logo.sessionTitle': '去logo-{date}'`。

## 不在本组

- `logoOutputDir` UUID 的问题（待确认，开发经理已排除）。
- 独立页的单张上传（卡上说已不适用）。

## 涉及文件（预计）

- `packages/media/product-pipeline/src/{logo-removal.ts,logo-removal-publication.ts,logo-page.ts,types.ts,index.ts}`
- `packages/media/ui-product-pipeline/src/client/{LogoResultCard.tsx,LogoResultCard.module.css,logo-entry.ts,logo-status.ts,logo-result-definition.ts,logo-api.ts,locales.ts}`
- 对应 tests（只新增或修改，不运行）

## 测试设计

- 计数函数在成功、失败、跳过三类组合下的输出，结果卡和独立页共用这个函数。
- 错误码到中文原因的映射，未知错误给兜底文案。
- 下载和预览接口的路径穿越防护：只能读本批次目录。
- 旧格式 publication 事件能兼容读取。
- 语言选择的优先级。
- 会话命名和工作区归属。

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
