---
kind: tutorial
description: "将本机 DSH 演示选题同步到 Baoluo Console，读取返工要求、提交样片并导出已审核清单。"
---

# 通过 BC 审核版本演示

[本机选题与录制](README.zh.md)生成制作项目，BC 保存正式选题、排序、文案、素材、审核记录和当前结论。两边不互相覆盖审核状态。

## 已确认成片入库

只查是否已经入库时，用 `pnpm demo:bc lookup PROJECT ID`。Windows 也可用 `.\scripts\release-review\bc-ready.ps1 -Lookup -Project PROJECT -Id ID -SshTarget user@host.example -RemotePort 8090`。它只登录、读取公告列表并退出，不上传、不修改审核或版本。结果中的 `references` 是同一视频在各批次和版本中的引用次数。`needs-review` 表示有相关记录但未确认完全一致，`not-found` 表示没有找到相关记录。

发布者已看过并明确采用某条成片，且要求放入 BC「待发布」时，使用 `ready`。它只写制作批次，不能关联发版日期、部署或标记已发布。仅需提交待审样片时使用下方的 `upload`。

从 `pnpm demo:review status PROJECT` 获取功能 ID 和完整制作摘要。确认它对应发布者看过的视频、封面、公告文案和体验入口。不要把 BC 队列摘要当成制作摘要。若素材有变动，先重新导入并请发布者确认。

```sh
pnpm demo:bc ready PROJECT ID --confirmed DIGEST
```

命令使用下文的 BC 环境变量。Windows 制作机也可以通过 SSH 连接访问 BC。首次配置时，在自己的 Windows 会话中输入有「版本公告」权限的专用账号。脚本用 Windows DPAPI 保护密码，文件位于当前用户的 `%LOCALAPPDATA%\Baoluo\DemoStudio\bc.credential.xml`。更换账号时重新配置。

```powershell
.\scripts\release-review\bc-ready.ps1 -Configure
.\scripts\release-review\bc-ready.ps1 -Project PROJECT -Id ID -Confirmed DIGEST -SshTarget user@host.example -RemotePort 8090
```

第二条命令打开临时 SSH 隧道，完成后关闭。用实际 SSH 目标和服务器上的 BC 端口替换示例值。首次使用前需核实主机密钥并配置免密 SSH。不要把密码写进命令或聊天。

成功时返回 `ready` 和 BC 制作批次、修订号。相同成片已在库时返回 `already-ready`，已发布时返回 `already-shipped`。若上次只保存了相同素材，重新执行会继续记录已确认的结论。遇到选题冲突、返工意见或修订号变化时，先在 BC 核对，不要覆盖或改用新批次绕过审核。

## 同步选题

在制作机进程中配置 `BC_URL`、`BC_USER` 和 `BC_PASSWORD`。地址使用 HTTPS 根地址或本机回环地址。凭据通过本机安全配置提供，避免写进脚本、聊天、命令行参数或项目文件。BC 账号需要「版本公告」访问权限。命令通过 BC 登录接口获取临时会话，结束时退出。

提前制作时，从 DSH 根目录执行 `pnpm demo:review studio LIVE_SHA HEAD`。用当前线上提交替换 `LIVE_SHA`。项目内的日期仅用于组织录制文件。批次由 `batch.json` 标识，保留项目目录即可继续制作。只在本机选题时无需连接 BC。核实功能可用范围，在 `topics.json` 补齐选题依据，再用生成的目录替换下列 `PROJECT`。旧版按日期建立的项目仍可使用原流程。

```sh
pnpm demo:review recommend PROJECT
pnpm demo:bc suggest PROJECT
pnpm demo:bc queue PROJECT
```

发布者在 BC 的「Baoluo → 版本公告 → 演示审核」里选择功能、调整顺序和入口。再次运行 `queue` 拉取选中且缺少成片或需要返工的项目。每次拉取覆盖本机 `bc-queue.json`，不会调用模型。

## 制作与回传

```sh
pnpm demo:bc work PROJECT
pnpm demo:bc produce PROJECT ID DIGEST
pnpm demo:bc upload PROJECT ID DIGEST TAKE
pnpm demo:bc export PROJECT
```

- `work` 处理本次队列中有商品套图脚本、未返工、无需付费的操作录制，录完上传视频和封面。它只运行一轮，不常驻监听。
- `produce` 指定单项。用队列中的功能 ID 和内容摘要替换占位符。复用模式追加 `--input PHOTOS --reuse PRIOR_RUN`，经用户明确授权的实录追加 `--input PHOTOS --allow-paid`。确认返工要求后再决定如何修改。优先重剪已有原片后用 `upload`，避免再次生成。
- `upload` 提交本机成片目录 `TAKE`，要求公告日期与功能 ID 相符。保留 BC 已编辑的介绍和体验入口，空白简介由成片文案补齐。示例图和示例参数在 BC 选择。上传不代替人工审核。
- `export` 将当前修订的已采用项下载到审核目录。没有通过的演示时，压缩包里只有空清单。它不会部署或修改正式 Web 版本。

## 中断与冲突

单项制作状态保存在 `bc-takes/`。重复操作会优先使用同一任务已经完成的样片。出现版本冲突时重新读取队列，核对意见和任务状态。已完成但未回传的文件使用 `upload` 接回。仅当确认旧任务已停止且没有未结费用时，才使用本机恢复命令处理卡在录制中的任务。BC 将文件和审核记录保存在其数据库旁的独立目录，备份时同时保留两者。

## 审核后存放

在「制作台」打开批次，勾选要录制的功能。审核采用后进入「待发布」。也可手动新建批次，录制基准填写完整提交 SHA，或填写便于识别的名称并在发版时人工确认。视频、封面、标题、简介、体验入口和示例变更会让对应审核失效。改顺序、制作备注、展示方式或发版日期可保留相同成片的结论。未发版前撤回原片会停止引用。

## 随 DSH 发布

普通发版无需打开 BC，也不消耗待发布成片。需要演示时，在「待发布」新建或选择目标版本，勾选一项或多项加入，再调整顺序和展示方式。可跨批次选择同一功能的一条成片。制作批次不会作为版本导出。需要再用历史成片时勾选「包含已发布」。

发版脚本用 Git 比较录制与候选提交。商品套图检查相关功能包，其他功能按来源提交推断涉及的包和应用，忽略文档和测试文件。依赖、运行配置和权限变化仍需由发布者核对。基准不明、历史不足或相关代码有变化时，回到目标版本重新确认采用，或只发该功能的文字。重新确认只适用于当前成片与该次确认的代码基准。

在 BC 的「演示审核」中打开「审核记录」，把最新修订号、版本日期和完整候选提交交给发布者。发布流程见 [dsh-release](../../.agents/skills/dsh-release/SKILL.md#web-演示随版本发布)。只有新的、已确认的文字公告才能关联演示。示例版本的短提交或备注不会匹配正式构建。

发布机从进程环境读取 `BC_URL`、`BC_USER`、`BC_PASSWORD`，使用有版本公告权限的专用账号。地址使用 HTTPS 站点根路径，本机回环可用 HTTP。发布脚本通过 `GET /api/announcements/{日期}/publication?revision={修订号}` 读取已审核页面和各项状态，按哈希下载媒体，传输结束时再核对修订。接口与 ZIP 导出共享审批和文件校验规则。审核人和时间只记录在发布侧。BC 服务未更新、账号不可用或没有可用页面时自动保留文字和历史。需要视频时先处理对应原因再重新构建。

## 更新预览组件

在 DSH 根目录运行 `node apps/web/scripts/release-demo/build-bc-viewer.mjs BC_REPO`。该命令将实际的 DSH 公告组件和主题编译到 BC 的 `console/web/release-viewer/`。BC 在同源框架中载入静态组件，演示数据由当前版本提供。历史条目来自生成组件时检出的 DSH。体验动作仅提示目标，不连接正式会话或执行生成。
