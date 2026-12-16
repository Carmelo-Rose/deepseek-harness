---
name: dsh-release
description: 把 DeepSeek_Harness 的某个提交发布到 AILAB 服务机的正式环境（:9090，Baoluo release 目录），并按固定顺序核对。支持「一条龙」：开场一次授权，从构建、封印、切换、停启网关到重启后核对全程不用人工干预。当用户说"发布正式环境/发布到服务机/上线/切正式/核对线上/验收线上/发完帮我检查"时使用。包含构建、封印、切换 repoRoot、更新日志写法与延后台账、重启后的服务器侧核对、页面核对、功能探针和脚本清单。
---

# DSH 正式环境发布与核对

线上 :9090 不是 `deepseek-harness` 目录，而是 `D:\hyk_sort\releases\` 下的 Baoluo release 目录。`promote-prod.ps1` 已废弃，不要用。
**不懂的词先看 [GLOSSARY.md](GLOSSARY.md)；历史发布记录和每次发布的收尾模板在 [RELEASE-LOG.md](RELEASE-LOG.md)；临时发版延后的更新日志在 [release-notes-backlog.md](release-notes-backlog.md)。**

服务机 `AILAB@192.168.1.198`（SSH 密钥 `~/.ssh/id_ed25519`）。**ssh/scp 用 PowerShell 执行**；复杂命令一律「写 .ps1 → scp 上去 → ssh 执行」，不要嵌套引号，不要 `| more`（会卡死）。`-EncodedCommand` 超过 cmd 长度限制会静默失效，只用于很短的只读脚本（UTF-16LE base64；输出末尾的 `#< CLIXML` 噪音忽略）。

## 总览：一条龙的六段

| 段 | 做什么 | 谁动手 |
|---|---|---|
| P0 开场授权 | 一次问清：发哪个提交、一条龙还是分步、更新日志怎么处理 | 用户回答一次 |
| P1 前置核对（只读） | 线上现状、漏掉的热修、更新日志检查、探针四问、registry 是否存在、**BC 项目对齐** | Agent |
| P2 构建·安装·封印 | `dev-apply` → `cand-build` → `cand-install` → `cand-verify` → 封印 | Agent（需要放行） |
| P3 切换 | 备份 → 改 `repoRoot` → 停/启网关 → 重启 `BC Model Control`（如需）→ **BC 跟进**（依赖新 runtime 的 BC 改动在 runtime 核对通过后再上） | Agent（一条龙）/ 用户点 Console（分步） |
| P4 核对 | 见 B 节，全部在主会话顺序执行 | Agent |
| P5 记录与收尾 | 在 `RELEASE-LOG.md` 追加记录，必要时写台账，更新本文件的坑 | Agent |

任何一段 FAIL：**停下汇报，不自动回滚**，给出回滚命令，由用户决定。

## 脚本在哪里

所有脚本的源码在本目录 `scripts/`，运行位置是服务机 `C:\Users\AILAB\dsh-tmp\`（**平铺，不分子目录**，脚本之间按这个路径互相调用）。改了脚本之后同步到服务机：

```powershell
Get-ChildItem .agents/skills/dsh-release/scripts -Recurse -File | Where-Object { $_.FullName -notmatch '\\examples\\' } |
  ForEach-Object { scp -i ~/.ssh/id_ed25519 $_.FullName "AILAB@192.168.1.198:C:/Users/AILAB/dsh-tmp/$($_.Name)" }
```

服务机上的 `.ps1` 必须是**纯 ASCII**（无 BOM 的 .ps1 会被当 GBK 读，中文乱码）；Windows 上的 Node 脚本用 `process.exitCode = …`，不要在有未关闭的 fetch 句柄时调用 `process.exit()`（libuv 断言，退出码 9）。

| 目录 | 内容 | 是否只读 |
|---|---|---|
| `scripts/verify/` | 重启后核对：`release-check.ps1`、`smoke-page.ps1`（+`.mjs`、`smoke-expect.json`）、`scan-tenants.mjs`、`latest-spawn.mjs`、`smoke-func.mjs`、`scan-product-jobs.mjs`、`scan-classifier.mjs`、`scan-templates.mjs`、`classifier-real.mjs` | 只读；`smoke-func --paid` 与 `classifier-real` 会调用外部接口，前者生图计费 |
| `scripts/release/` | 发布：`dev-apply.ps1`、`dev-head.ps1 -Installed <提交>`（只读）、`check-release-notes.mjs --repo <目录> --live <线上 release 目录>`（只读，逐条比对已发布的更新日志，并提示延后台账）、`cand-build.ps1`、`cand-install.ps1`（内含 `pin-vitest.cjs`；bundle 版本沿用线上 `tarballs\` 里唯一的 `baoluo-deployment-bundle-*.tgz`）、`cand-pack.mts`、`cand-assemble.mjs`、`cand-assemble-fb.mjs`（含 feedback-ledger 的装配路径，热修包装脚本用）、`cand-verify.mjs`、`seal-cand.mjs`、`seal-run.ps1 -Src -Rt -Gw [-LiveRt]`、`switch-repo-root.ps1`、`restart-model-control.ps1` | **写操作**（`dev-head`、`check-release-notes` 只读） |
| `scripts/release/examples/` | 热修、registry 切换、**改 overlay 的封印与切换**（`seal-temp-gateway`、`switch-with-overlay`，用法见「常规发布的坑」）的包装脚本模板；热修和 registry 的里面是 `<...>` 占位符，复制后改成本次的值，没改完脚本会拒绝运行 | 写操作 |
| `scripts/real-run/` | 商品套图真实出图工具（`pset-*`），见「商品套图真实出图」 | **会发起真实任务、会生成一次性登录链接，只在用户点名时用** |

`patch-runtime-dependencies.mjs` 使用候选源码的 `pnpm-workspace.yaml` 对 npm 安装后的精确包名和版本逐包应用补丁；`cand-verify.mjs` 检查已安装副本及消费者的精确依赖解析。中途中断可能留下部分补丁：未封印时可重新运行 apply 与 check，或按安装流程新建候选；校验失败就停止发布。现有封印不涵盖第三方 `node_modules` 文件，封印前必须完成补丁检查，封印后禁止再应用补丁。

## 硬规则

1. 没有用户明确的正式命令（P0 里给出提交并选定执行方式），不碰 :9090、`D:\hyk_sort\releases\`、`D:\hyk_sort\dsh-lan`。**一条龙授权只对这一次发布、这一个提交有效**，不延续到下一次。
2. **防护钩子**会拦截。被拦时让用户在**笔记本终端**执行放行命令（30 分钟有效；钩子和放行文件都在笔记本，不在服务机）。不要自己创建、编辑或绕过放行文件。一条龙在 **P2 开始前一次性**要放行，预计需覆盖构建约 10 分钟 + 封印 + 切换 + 核对约 25 分钟，可能要续一次；过期只暂停并再要一次。
3. **不使用 Console 管理员登录态。** 网关停/启：一条龙或用户明确授权时，用 P3 里的进程方式；分步模式由用户在 Console 点。
4. 只读核对不需要放行，随时可以跑。
5. **任何一步核对 FAIL 就停下汇报，不要自己回滚**（一条龙也一样）。汇报里给出回滚方式，由用户决定。
6. 自动模式的权限分类器可能拦下付费请求或真实发送。被拦就停下让用户决定或由用户自己在终端执行，不要换命令绕过。
7. 密钥只读不印：脚本从 `runtime.env` 取 key，输出里一律替换为 `<redacted>`；临时命令同样不得输出密钥值。

## 远端版本与实际产物（P0 前、P2 前、P3 前）

在本机仓库根目录调用 [resolve-release-main.ps1](resolve-release-main.ps1)，该脚本只在发布工作站使用，不上传。每次执行后确认成功，失败不得继续。它刷新两个仓库的远端引用，不切换分支，不改工作区。

1. P0 前运行 `& .\.agents\skills\dsh-release\resolve-release-main.ps1 -Phase Plan`。记录返回的 DshMain、BcMain 和 UTC。只用本轮刷新且与远端一致的完整 SHA，禁止拿本地 HEAD、旧 origin/main、服务机检出或候选目录名代替。网络或权限失败时停止，不回退到缓存。
2. 从 DshMain 创建隔离候选，保留当前工作区。用 `git log --left-right --oneline <DshMain>...<线上提交>` 和 `git cherry -v <DshMain> <线上提交>` 分类线上独有改动，逐项核对等价提交、合并提交、热修、公告及有意撤销项。只补确需保留的差异，冲突和撤销意图不明时询问。记录候选相对基准的全部附加提交和文件差异。
3. 构建前执行 `& .\.agents\skills\dsh-release\resolve-release-main.ps1 -Phase Build -DshMain <计划值> -BcMain <计划值> -Candidate <候选完整 SHA>`。切换前用相同参数将 Phase 改为 Cutover。远端前进时暂停，列新增提交与影响，重新定基、核对公告和依赖、按需重建。已明确锁定具体提交或变更超出授权时先问。明确指定的旧版和热修仍在三个时点运行 Plan，手工比对指定提交和最新远端，记录例外，不能伪填基准。
4. **跳过探针仍需核对版本**。P1 和 P3 重启后分别从监听进程、启动包装、Console 项目 cwd、租户启动参数（如有）和 repoRoot 定位实际运行目录。核对 runtime 构建记录、封印与目标 SHA，核对运行网关 dist/bin.js 的 SHA-256 与目标构建产物、启动时间及来源。对跨项目功能逐项核对目标路由、字段、策略和本机依赖。无可信构建记录时明确标为未验证，不能用源码提交、单个字符串或端口存活代替。关键依赖不符时停止，已切换的部分单独报告，不宣称完整上线。
5. 用户要求不做探针时跳过对应 P4 项目，不登录、不发请求、不触发付费任务。该选择优先于下文默认探针和 BC 跟进顺序中的探针要求。版本核对只读部署信息和产物，不代表业务验收。

## P0 开场授权（一次问完）

用 `AskUserQuestion` 最多问四件事（第 4 件仅当 P1.7 的 BC 跟进清单非空）：

1. **发布基准**：普通发版默认取下文 Plan 刷新的远端 main，报出 DSH、BC 两个 SHA 和线上差异。用户已说一条龙、台账或跳过探针的选项不重复问。只有用户明确指定旧提交或热修范围时才偏离远端 main，列明排除项和原因。
2. **执行方式**：「一条龙」（授权我从构建到核对全部执行，仅到放行时需要你在笔记本终端动一次手）/「分步确认」（每个写操作前问你）。
3. **更新日志**：新增条目 / 并入已有未发布条目 / 延后（临时发版选这个，见「更新日志」）。
4. **BC 跟进**：P1.7 查出的 BC 改动要不要在 DSH 上线并核对通过后一起上（给推荐：依赖新 runtime 的跟在 DSH 之后上）。

「一条龙」的授权范围：构建、安装、封印、改 overlay 和配置（先备份）、切 `repoRoot`、停/启网关、重启 `BC Model Control`、重启后全部核对（含付费生图探针）、写发布记录。**不含**：回滚、改任何不属于本次发布的配置、读或打印密钥。

## 正式配置：每次发布保留

正式配置属于部署，不随 DSH 默认配置启用。发布前从正在运行的 `tenant-runner` 确认网关策略目录，核对 `D:\hyk_sort\dsh-lan\config\gateway.config.yaml` 的 `harness.repoRoot` 与 Baoluo Console 项目文件中 `dsh-gateway` 的 `cwd`；候选目录名不能代表当前线上选择。

正式网关不再启用提需求。发布前从 `tenant.cordis.patch.yml` 删除整段 `id: ui-feature-request`，并从启动环境去掉只供该插件使用的 `GITHUB_FEATURE_REQUEST_TOKEN`。迁移步骤见[升级说明](../../../docs/upgrade-guide/v0.2.2-rc.2/remove-hosted-feature-requests/guide.zh.md)。

封印前核对候选网关不再包含 `ui-feature-request`，并保留既有共享及角色策略。安装后的商品套图目录必须包含 `hat-fairwhale-v1`（正式）与 `scarf-fairwhale-v2`（正式）；旧 `scarf-fairwhale-experimental-v1` 保留供历史任务调用但不列入选择器，并通过模板清单与资源校验。网关策略有改动时创建新的网关目录，与候选 runtime 一起封印，再切换 Console 的 `cwd` 和 `harness.repoRoot`。

重启后用 `smoke` 成员账号核对帽子位于正式区、围巾位于正式区、两者九张预览能加载，以及侧栏没有「提需求」按钮。检查不触发付费出图；`smoke-page` 已覆盖。

## 更新日志

更新日志是打进客户端 bundle 的 `packages/client/ui-release-notes/src/notes/release-notes.json`，不跟服务器走，发布后再补就得再发一次。

### 写法标准：短、人话

- 每版 **≤ 4 条**（用户明确要求补写上游直观改动时可到 5 条）；每条**一句话、尽量 ≤ 20 字、最多 30 字**；**不加句号**，不用分号、顿号串多个点；格式「模块：变化」。
- **越短越好，只写用户能感知的变化**：能删的修饰、条件、范围、数量（「一次最多 10 张」「成员可用」）都删。用户 2026-11-09 手改的示范：「图片生成：新增 GPT Image 2.6」「图片生成：新增「爆款主图」灵感模板」，不写档位、不写「换模特和场景」。
- 只写用户在界面上看得到的变化，用界面上出现的词（主图、SKU、违禁检测、继续生成），不写实现词（重试、合并、迁移、兜底、拿不准），不写 PR 号，不写防御性补充（「原有目录不会被改动」）。拿不准是否已对用户生效的功能（比如是否对成员开放）不写，先核实。
- 按变化性质分三类：新增能力放 `features`（新功能）；已有能力的体验提升放 `improvements`（改进）；解决原有错误或异常放 `fixes`（修复），即使文案描述的是修复后的效果，也不归入改进。修复只写症状，一条只讲一件事。
- 对照本次发布提交和延后台账逐项核对用户可感知的修复；拟写入公告的修复归入 `fixes`，未写入的注明原因。空分类保持为空，不为凑标签虚构条目。
- 上游同步（`merge(upstream)`）带来的变化：只挑普通用户一眼看得懂、界面上点得到的（如「请求失败后可点「继续生成」」），开发者、桌面端专属、内部行为的一律不写。
- 写完自检：每条能不能念给不懂技术的同事听、一遍听懂。
- 对照（来自 11-05 条目，**已发布，不改**，只作示例）：
  - 坏：商品套图按 logo 颜色和图案区分 SKU，同款不同角度会合并；款式拿不准时明确提示失败，原有目录不会被改动。
  - 好：商品套图：按 logo 颜色、图案区分 SKU，款式不确定时提示失败。
  - 坏：商品套图完成后明确显示全部完成、部分成功或失败，并列出失败图片和原因，可一键把失败的主图填回输入框重试。
  - 好：商品套图：完成后显示成功/失败情况，失败的主图可一键重试。
- `confirmed: true`；`en` 可省（缺省回退中文）；三个分组都是必填数组，没内容写 `[]`（界面上空组不显示标题）；只写中文。草稿先给用户确认，确认后才写入，不确认不写、也不跳过这一步直接构建。

### 三种处理方式（P0 就选定）

- **新增条目**：id 取发布当天日期，必须晚于线上最新；同一天不新建第二条。
- **并入 `PENDING`**：`check-release-notes.mjs` 标 `PENDING` 的条目还没发布，可以继续改，把本次内容并进去。
- **延后**（临时发版）：适用于热修、验证性发版、纯配置、内容太少。做法：
  1. 保留线上已发条目，不新增公告。若远端已有未上线的 PENDING，说明随包发布的影响并确认处理方式，不能把随包弹出的公告记作延后。
  2. 把本次**用户能感知**的变化，各用上面的写法写一行进 `release-notes-backlog.md`，状态 `待写`；没有可感知变化就写「无」，也要留一行。
  3. `RELEASE-LOG.md` 里写明「更新日志：延后，N 条入台账」。
  4. 下次新增公告前逐条核对待写项的实际部署状态。未交付、未开放或依赖未就绪的继续待写，去重后仅纳入可用项。切换后从实际客户端包确认条目及内容，才把对应台账改成 `已写入 <条目 id>`。
  5. 延后期间用户看不到更新弹窗，这是预期。**不要回写到已发布条目**：已点过「知道了」的人不会再弹，还会被检查判 `CHANGED` 拦住发布。

### 硬检查（构建前必做）

先以运行配置和进程定位线上 runtime，用 `node C:\Users\AILAB\dsh-tmp\check-release-notes.mjs --repo <候选源码目录> --live <线上 runtime>` 比对实际公告包，构建前可从精确候选提交导出公告和台账。已发布条目按 ID 原样保留，缺失时从线上对应提交恢复正文及相关测试，遇到内容冲突先问。MISSING、CHANGED、RETROACTIVE 未解决不得构建。安装时复核，切换后再对比实际运行目录，此时仍有 PENDING 说明预期公告没有上线。台账提醒不代表公告已交付。

新增条目会被测试锁死：`ui-release-notes/tests/notes.client.spec.ts` 和 `overlay.client.spec.tsx` 写死了最新条目的 id 和文案，要同步改，再跑 `npx vitest run packages/client/ui-release-notes`。更新日志在 `node_modules\@deepseek-ai\dsh-client-ui-release-notes\lib\client.js`，不在前端入口文件里，所以新包的入口 `index-*.js` 文件名和线上一样是正常的；核实时搜这个文件里的日期。

## Web 演示随版本发布

普通发布默认使用 `text`。用户没有要求带视频时，沿用原来的文字公告流程，不询问演示、不访问 BC 公告服务、不发起选题或制作。原有网关与 BC 版本对齐仍按发布规则执行。选题、制作、审核可以单独进行，不会触发发布。已有历史演示随原清单保留。

仅在用户要求带视频时，从 BC「待发布」为具体日期选择成片，记录候选完整 SHA、修订号、展示方式和顺序。可跨批次使用，不需要重新录制。发版前从有 Git 历史的 DSH 仓库执行 `node .agents/skills/dsh-release/scripts/release/release-media.mjs preflight DATE REVISION SHA`，按项报告结果。`current` 和 `unchanged` 继续采用。`changed` 和 `unknown` 提醒用户在目标版本内查看成片并重新确认适用性，或保留文字。有新审核结论时使用新的修订号。不要替用户审批。

1. P1 先比对线上公告和台账。只给最新且比线上所有日期都新的已确认条目关联 BC。每项的核心变化都要写进文字公告。候选 SHA 调整后更新目标版本并重新比较相关代码，保留未受影响的审核结论。带视频的构建机需能访问 [BC 发布接口](../../../scripts/release-review/BC.md)，同时同步 `publication.mjs`、`release-media.mjs`、`switch-runtime.mjs`、`smoke-release-media.mjs` 和修改过的包装脚本。不要在命令行、日志或构建记录写凭据。
2. P2 的 `cand-build.ps1` 在隔离检出中核对历史，使用 `-LiveRel` 和 `-DemoRevision` 冻结。默认 `text`，不访问 BC。数字代表明确选定的审核修订。修订变化、服务不可用或版本不符时，本次只发文字。逐项核对状态、类型、文件头、SHA-256 和落盘内容，失败单项不进入播放器。核对输出中的原因并记入发布记录。已上线历史缺失或损坏应停止并从备份恢复。不要通过删除历史让构建通过。
3. 默认素材库是 `D:\hyk_sort\dsh-lan\release-media`，可用 `-MediaStore` 指定独立绝对路径。使用支持硬链接的同一持久卷，发布账号可写，租户运行账号只读。仅挂载候选自己的快照，地址为同源 `/release-media/<日期>/<功能 ID>/<摘要>.<扩展名>`。禁止原地改写文件。安装、验证和封印核对候选记录、实际客户端包、Web 路径和媒体。构建后若变更顺序、文案、入口、通过项或文件，重新冻结并完整构建新候选。不可手改产物或复用旧快照冒充新修订。
4. P3 备份当前和可回滚 runtime 的 `release-media.json` 与引用的快照目录，保留绝对路径和访问控制。历史硬链接按不可变文件备份，不要求还原后保持链接关系。切换脚本核对当前版本和冻结时的基准。首次从没有媒体记录的旧版升级时允许空历史。回滚只认记录中的直接前版，需要单独授权。网关重启后核对真实运行目录。禁止按文件年龄清理快照，自动清理只限本次未完成的上传临时目录。
5. P4 使用 `node release-media.mjs verify <实际 runtime>` 核对记录。旧版回滚没有此记录时按旧版流程核对。获准执行页面探针时，`smoke-page` 检查实际首屏、翻页、历史回看、登录后的分段响应与缓存，不点击体验入口。用户跳过探针时明确记为未验证。P5 记录审核位置、修订、已采用项、降级原因、素材快照、核对结论与回滚目标。

6. 仅当实际运行版本已确认上线且本次包含新演示时，用有 BC 公告权限的受控进程执行 `node release-media.mjs shipped <实际 runtime>`。只登记实际采用项。回执失败单独报告并用相同记录重试，不为登记回执再次发版。下载、构建、模拟演练和回滚都不登记。登记后该版本只读，“已发布”表示曾交付过，回滚时保留交付历史。

## A. 发布（P1–P3）

**P1 前置核对（只读，不需要放行）**

先按照 P0 前的 Plan 记录定位基准。用户跳过探针时，不执行下文的 release-check、页面登录或功能请求，直接读取部署配置和进程。只在实际构建环境执行发版所需步骤，本机检测遵循当前工作区规则。

1. **看线上现状**：`release-check.ps1` 从 `gateway.config.yaml` 的 YAML 或 JSON 内容读取 `harness.repoRoot`。如果 `repoRoot` 不是 9090 进程启动时的那一套、封印报 `file changed after export`、租户后端在 "another release"，多半是另一个会话已经切好但没重启。这种情况新 runtime 要对着 Console 里配的那个网关目录封印，并告诉用户这次重启会两套一起生效。
2. **查漏掉的热修**：`git cherry -v <新提交> <线上 release 的提交>`，标 `+` 的是「线上有、新提交没有」，直接从 main 打包会弄丢它们（2026-10-14 的 image2 回归）。
3. **registry 是否存在**：`state/tenant-deployments.json` 在不在。**2026-11-06 15:41 已被退役**，此时租户按 `repoRoot` 启动，只切 `repoRoot` 就够；文件回来了就要走 registry 配方（见 P3）。
4. **更新日志**：按线上提交到候选的完整差异逐项核对已合入 PR 的用户可见变化和直接提交。按需翻页，不能只看最近 60 个 PR、合并时间或标题。未合并 PR 默认排除，用户明确要求纳入时才处理，合并后从 Plan 重新开始。对照线上公告、候选公告与台账，记录未发布、已发布未回归和本次待写三类差异。
5. **变更清单 + 探针四问**：逐项梳理本次相对线上的新增和修改功能（含热修），为每项定可观察的验收结果和执行方式，写进发布记录（「无」也要写）。
   1. **新增或改名的入口？** → 改 `scripts/verify/smoke-expect.json`。否则入口消失了 `smoke-page` 也照样 PASS。
   2. **新接的上游或新 key（生图、视频、识别）？** → 给 `scripts/verify/smoke-func.mjs` 加探针。否则 key 过期了照样 PASS。
   3. **新的必填配置项？** → 给 `scripts/verify/scan-tenants.mjs` 加不变量。
   4. **新增了模型、档位等取值？** → 对比 Console 角色 overlay 与 runtime 的词表（image2 看 `IMAGE2_*`）。Console 目录必须**与 runtime 同批或之后**发布，否则 image2 全部能力静默为空，而 `release-check` / `smoke-page` 全绿（2026-11-06：成员报「1 images per run is not available」）。
   改探针的改动尽量和功能放同一个提交，并同步到服务机。探针**失败**的那类（入口被删、上游被换）会直接报错，到时改清单即可。确实无法安全、稳定自动检查的部分，记原因、替代方法和未覆盖范围，不得视为 PASS；涉及付费或外部提交的检查按已有授权范围执行。
6. 核对 `config\model-control.env` 的 `DSH_MODEL_DEFAULT_RELEASE`：「发布到全部」用它，值过期会把全部租户指向旧 release。若它不是新的正式 release，在 P0 一并问用户要不要同时改。
7. **BC 项目对齐（只读，每次发布都过一遍）**：DSH 的发布和 BC（`D:\workspace\baoluo-console`，GitHub `Carmelo-Rose/baoluo-console`，服务机检出 `D:\hyk_sort\apps\baoluo-console`）有依赖，不能只看 DSH 一侧。逐项查并写进发布记录（「无」也要写）：
   1. **BC 有没有领先 main 的分支或 PR**：`git -C D:\workspace\baoluo-console fetch origin; git log --oneline origin/main..origin/<分支>`，`gh pr list -R Carmelo-Rose/baoluo-console`。提交信息里有 `DSH must be released before` 之类的依赖说明，就是「要等新 runtime」的那类（2026-11-09 的 `feat/qianwen-plan-provider` 就是，和 DSH `d0f269a` 成对）。
   2. **本次 DSH 提交有没有对应的 BC 一侧**：新模型/档位（`IMAGE2_*` 词表、`docs/entitlement-catalog.json`）、新 provider 或 env（如 `DSH_QIANWEN_PLAN_KEY_FILE`）、新功能声明（`features.yaml`）、新 overlay 项。DSH 单独上线不会报错，而是在 BC 配置跟上之前静默不生效或发布后才报错。
   3. **服务机 BC 检出的漂移**：`git status` / `git log` 对比 `origin/main`。别人的未提交改动（`agent/procman.py`、`gateway/bundle/*.cordis.yml`、`run-gateway.cmd` 等）不要 reset / clean；有意撤回的文件（如 `gateway/roles/admin.cordis.patch.yml`）记进「BC 跟进」清单。
   4. **产出一份「BC 跟进清单」**，P0 问用户：「BC 要不要一起上」。顺序规则：
      - **依赖新 runtime 的 BC 改动（新 provider、新模型取值、新 overlay 项）一律在 DSH 上线并核对通过之后再上**，同一个发布窗口里做，但在 DSH 之后；否则旧 runtime 拒绝新值或把轴清空。
      - **不依赖新 runtime 的 BC 改动**可以先上，也可以一起上，由 P0 决定。
      - BC 里需要用户手动录入的密钥（如 Token Plan key）不由 Agent 代填，只提示用户去 Console 对应页面填。
      - 没有明确指令不切任何租户的路由到新 provider：先让能力在目录里可选，默认行为不变。

**P2 构建·安装·封印（从这里开始需要放行；都在 `C:\Users\AILAB\dsh-tmp\`）**

1. 先执行下文 Build 步骤，通过后再将精确候选引用用 bundle + scp 送到服务机 dsh-dev。核对本机候选、服务机导入引用、构建检出的完整 SHA 均一致。只在源码、构建配置、网关策略和产物记录一致时复用候选。
2. `cand-build.ps1 -Sha <sha> -Work D:\hyk_sort\apps\dsh-cand-<sha> -LiveRel <线上 release 目录> -DemoRevision <修订号或 text>` → `cand-install.ps1 -Work <同上> -Rel <新 release 目录> -LiveRel <线上 release 目录>` → `node cand-verify.mjs`。约 7–10 分钟，BelowNormal 优先级，用后台执行。`cand-install` 已自动钉住线上 vitest 版本（原来每次都要手动续装）；安装被中断必须 `rmdir /s /q node_modules` 后整装一次，并对比 tarball 条目与已装文件。如需把本次已打包但 bundle 未列出的依赖加入部署包，先在同一 PowerShell 会话将 `DSH_RELEASE_BUNDLE_EXTRA` 设为逗号分隔的包名（逗号间不留空格），再运行 `cand-install.ps1`；每个包必须出现在本次 `pack-manifest.json`，bundle 会固定到该包的本次打包版本。
3. **封印（必做）**：网关启动会校验 `<repoRoot>\management\release.json`，缺了或字节对不上就拒绝启动。
   - 构建克隆目录里：`node --import tsx/esm C:\Users\AILAB\dsh-tmp\seal-cand.mjs <克隆目录> <候选 release 目录> <网关策略目录>`，或包装脚本 `seal-run.ps1 -Src <克隆目录> -Rt <候选 release 目录> -Gw <网关策略目录> [-LiveRt <当前线上 release>]`（封印后顺带做两次只读校验）。
   - 网关策略目录取 `tenant-runner` 命令行里 `--patch <目录>\tenant.cordis.patch.yml` 的 `<目录>`，**不是** `dist\tenant-runner.js` 所在目录，否则误报 `file changed after export`。
   - `apps\baoluo-console\gateway` 里没有 `gateway.config.yaml`：拷一份到临时目录（放线上配置 + `node_modules` junction），对副本封印，再对真实目录校验（2026-11-06 做法）。
   - `features.yaml` 不在封印的 `policyFiles` 范围内，只复制进 runtime 的 `management\`；只新增功能声明时，复制网关目录加声明、用它封印，线上策略路径不必改。新包含输入框入口的插件必须先声明，否则封印报 `management coverage: declare business features for ...`；声明后默认值不变，但 `reconcileCapabilities` 会把新功能默认授给 admin 角色。
   - 封印后运行 `node scripts\verify-management.mjs <rt> <gw> D:\hyk_sort\dsh-lan\config\gateway.config.yaml` 再校验一次。**封印后不要再改候选目录或网关策略文件。**

**P3 切换**

1. **备份**到 `D:\hyk_sort\backups\dsh-release-<日期>-<sha8>`：`gateway.config.yaml`、`model-control.env`、违禁检测报告存储（有 registry 时再加 `tenant-deployments.json`）。
2. **无 registry（现状）**：`switch-repo-root.ps1 -To <新 release> -Gw <匹配的网关策略目录>`（校验封印 → 改 `repoRoot` → 再校验），然后**停启网关**：取 9090 监听 PID → 它的父进程（cmd 包装）→ 核对命令行确实是 `dsh-gateway` 的启动脚本 → `taskkill /T /PID <父 PID>`。ConsoleAgent（`restart: on-failure`）约 6 秒自动拉起；杀前、杀后都核对身份，不要碰 `BC Model Control`、灰度租户或别的 node 进程。如果端口 PID 和启动时间都不变，先查是不是由独立计划任务持有，别把「没停」当成「停了又自动重启」。需要改 `DSH_MODEL_DEFAULT_RELEASE` 时再跑 `restart-model-control.ps1`。
3. **有 registry**：只切 `repoRoot` 会让所有租户启动失败（`legacy CLI mapping requires sourceCli`）。复制 `examples/prepare-registry.example.mjs` 改名生成候选分配表和切换计划（正式 release 不带 `sourceCli`，灰度保留原目标只改 `sourceCli`，已有 id 不改、新建 id；显式正式租户也要改指新 release）；**必须在网关停止、持发布锁时**用 `examples/switch-registry.example.mjs` 原子替换分配表、`repoRoot` 和 `model-control.env`，再 `restart-model-control.ps1`。因为 ConsoleAgent 会在几秒内把网关拉回去，来不及切分配表，所以这种情况**退回分步**：用户在 Console 停、切完后在 Console 启（这一条是按机制推断，未实测）。
4. **BC 跟进**：按 P0 确定的范围和依赖顺序执行。以目标提交构建新的网关目录，保留正式配置，记录 dist/bin.js 摘要和目标提交。网关策略变化必须配套重新封印。备份并切换实际 Console 项目 cwd、匹配的 runtime 和必要配置，按 P3.2 重启。仅更新服务机源码、重建其他目录或重启 Model Control 都不能交付新网关。Console 前端、通知器、本机协议分别记录是否需要更新和实际交付范围。
5. 切完等网关起来，进入 P4。**回滚命令随时备好**：`switch-repo-root.ps1 -To <上一个 runtime> -Gw <上一版策略目录> -Rollback` 后按 P3.2 重启；有 registry 时还要从备份目录恢复分配表、`gateway.config.yaml`、`model-control.env` 和违禁检测报告，重启 `BC Model Control`。如果这次重启同时带上了别的会话切好的网关目录，要连网关一起退，并把 Console 里 `dsh-gateway` 的 `cwd` 改回上一个网关目录；具体目录名以 `release-check.ps1` 当时输出和发布记录为准。

### 常规发布的坑

- **先判断运行状态再动手**：线上有别人挂着没重启的发布是常见情况（见 P1.1）。
- **防护钩子**：本机写出的脚本只要出现 `dsh-lan` 字样就会被拦，只读命令也一样。封印只碰 `releases\`，脚本里不要写配置路径；放行 30 分钟有效，被拦就停下等用户，不要拆字符串绕过。
- **平台限定包是可选依赖**：`cand-assemble.mjs` 通过候选源码的 `packedManifest` 和 `acceptsNpmPlatform` 读 tarball 的 `os` / `cpu`，兼容包放 `dependencies`，其他放 `optionalDependencies`；调用需第四个参数 `<构建源码目录>`。不要用 `--force` 绕过平台检查，也不要省略正式环境需要的可选原生包。
- **新增客户端 chunk 必须在 `files` 白名单里**：`cand-verify.mjs` 第 3b 步会扫描 `require.async("./client.*.js")` 引用的分片是否存在（2026-11-06 库存核对 Worker 缺失事故，见 RELEASE-LOG）。
- **启动路径以实际启动链为准**：Console 的 `cwd`、计划任务、PowerShell 启动脚本、CMD 包装脚本可能各自引用网关目录；发布前逐一核对，切换时统一，保留旧值用于回滚。封印不一致时准备新的 runtime 和网关目录，不改写正在使用的。
- **稀疏 worktree 不能提交**：`git sparse-checkout` 的 worktree 里 lefthook 检查会失败，改发布文档用完整 worktree，确认提交成功后才删 worktree。
- **改正式 overlay 的发布：对临时副本封印，上线前一刻才写真实目录**（2026-11-14，加 `logoStoreDir` 等三项）：`examples/seal-temp-gateway.example.ps1`（备份 → 复制网关目录到 `D:\hyk_sort\tmp\gw-seal-<tag>`、`node_modules` 做 junction、放入线上 `gateway.config.yaml` 和新 overlay → 封印 → 校验两次，不碰真实目录；`-OverlayExpectHash` 防止期间别人改了 overlay）→ `examples/switch-with-overlay.example.ps1`（把封印时用的同一份字节拷进真实目录 → 对真实目录校验 → `switch-repo-root` → 杀 `run-gateway` 父进程树并等网关拉起）。两个脚本复制到服务机时去掉 `.example`，且必须纯 ASCII。overlay 里新增的键，旧 runtime 会忽略，所以「先改 overlay、后换 runtime」不影响租户。
- **回滚时 overlay 要先还原**：旧 release 的封印记录着旧 overlay 的哈希，真实网关目录的 overlay 改过之后，用旧封印校验会报 `file changed after export: bundle/product-pipeline.cordis.yml`，网关**拒绝启动**（2026-11-14 实测）。所以回滚顺序是：把备份目录里的 `product-pipeline.cordis.yml.before` 拷回 `apps\baoluo-console\gateway\bundle\` → `switch-repo-root.ps1 -To <旧 runtime>` → 重启网关。只改 `repoRoot` 不还原 overlay 会起不来。
- **`cand-verify.mjs` 的「patch references … not installed」要先看是谁引用的**：它扫网关目录下所有 yml，2026-11-14 报出 3 个已被上游 rc.2 合并掉的包（`dsh-api-account-controller`、`dsh-deepseek-account-platform`、`dsh-office-to-pdf`），引用者全是 BC `gateway/tests/fixtures/*.yml` 的测试夹具，不是生产补丁（租户补丁 0 处、新 runtime 自带 base/web 补丁 0 处）。脚本已改成跳过 `tests` 目录，并改为直接检查新 runtime 自带的 `dsh-base`、`dsh-web-app` 两份补丁（233 个包全部在）。BC 的夹具本身还是旧的，BC 侧跑网关测试可能因此失败，记入 BC 跟进。
- **`cand-build.ps1 -Sha` 要完整 40 位 sha**：短 sha 会在检出后被判不一致而中止（2026-11-18）；中止后先删掉半成品的 `dsh-cand-*` 克隆目录再重跑。
- **选品授权检查插件子路径**：Console overlay 引用 `@deepseek-ai/dsh-experimental-luopan-report/picks-access` 时，候选包必须能通过 Node 导入该入口；分别核对有授权、无授权和撤销授权的组合。普通成员的页面核对不能覆盖该角色差异。与现用网关策略不匹配的旧封印也不能作为回退证据。
- **构建前检查外置字标**：从生效的违禁检测配置和 `PRODUCT_COMPLIANCE_LOGO_REFERENCE` 确定文件路径，检查可读性。标准图位于 runtime 和策略封印之外（2026-12-02 缺文件时封印仍通过）。恢复时使用历史验收确认过的相同字节，再跑字标核对。
- **删改已发布的更新日志条目**（用户单独同意时才做，如 2026-11-18 删掉 11-14 的一行）：`cand-install.ps1 -AllowChangedNotes <id>` 把该条目的 `CHANGED` 放过一次，其余条目照常拦；不要用它写新内容，新内容进新条目。
- **提交被 rebase 之后，dsh-dev 要先复位**：`dev-apply.ps1` 只做 `--ff-only`。先送过一个本地提交（如更新日志）、后来它被 rebase 成新提交时，dsh-dev 的 main 上有旧提交，ff 会失败。确认 `status --porcelain --untracked-files=no` 为空后 `git reset --hard <共同祖先>` 再重新 bundle（用脚本做，不要在 ssh 里嵌套引号）。不再需要的候选目录 `D:\hyk_sort\apps\dsh-cand-<旧 sha>` 留着，由周清理任务或用户决定删。

### 热修发布（只送几个修复提交，不带 main 上还没发过的提交）

2026-10-20 整品识别修复的做法，从决定到切换约 12 分钟：

1. 本机临时 worktree：`git worktree add --detach <短路径> <线上 release 的提交>`，`core.longpaths=true`；`git cherry-pick` 只挑修复提交。用完 `git worktree remove --force`，并留一个本地分支指向发布提交，方便以后对账。
2. bundle + scp 到服务机 `dsh-dev` 的同名分支，再 `cand-build.ps1`（约 4 分钟）。
3. 服务机上依次运行三个包装脚本（示例在 `scripts/release/examples/`）：`rel-install-*`（打包 → 用线上 lock 做种子装 → 钉 vitest → `npm install` → 校验 → 封印）；`overlay-*`（给网关 overlay 加一行配置，**必须在封印之前做**，先备份）；`switch-*`（校验封印 → 只改 `repoRoot` → 再校验 → 确认网关进程号没变）。
4. overlay 为什么要在封印前改：封印覆盖策略文件，网关启动时不校验封印，所以手改后封印对不上也照常跑——不要依赖这一点。旧 runtime 遇到不认识的新配置项会忽略（schema 非严格），所以 overlay 先改、runtime 后换，不影响回滚。
5. **热修必须同步回 main**，否则下次从 main 打包会把修复弄丢。更新日志**默认走延后台账**（除非用户要求本次就公告），不要回写已发布条目。

## B. 核对（P4：网关已重启后，或随时只读检查）

**全部由主会话顺序执行，不派子代理**（用户 2026-10-22 定的偏好；只有「编写探针」时可派只读调研）。**任一项 FAIL 立刻停止后续步骤并汇报，读取失败标为未验证，不当 PASS，也不启动付费生图。** 冷启动时可向 `smoke-page.ps1` 传入 `-GatewayDir <已核实的实际网关目录>`，让探针在第一个租户后端拉起前就能找到网关入口。

1. `release-check.ps1`：9090/9091 同一个进程在监听、封印校验通过、所有在跑的租户后端都在配置的 release 上、前端 bundle 含 `ModeChip`、近 20 分钟写过的租户日志里**最近一次启动之后**无模块/封印报错、HTTP 302/200。末行 `RESULT: PASS` 或 `FAIL (n)`。**网关刚重启、还没有任何租户后端在跑时它会报 FAIL(2)**（「no tenant dsh-web processes」，并且因为从租户命令行里取不到网关策略目录，封印那项也跟着找不到 `scripts\verify-management.mjs`），这是已知局限不是发布问题：先跑第 2 项 `smoke-page`（登录会按需拉起 smoke 租户），再跑 `release-check`。
2. `smoke-page.ps1`：用专用账号 `smoke`（member 角色）的一次性登录链接，在服务机上用无头 Chrome（Playwright）登录，检查八个入口（生成图片、商品套图、商品违禁检测、1688 筛款、图片反推、视频反推、口播去停顿、批量去 logo）都在、没有未捕获异常、不是停在登录页；按 `smoke-expect.json` 的 `productSetFolders` 逐级进入商品套图目录，等待实际货号列表至少出现一项；再核对 `formalTemplates` 的正式模板及各九张预览、侧栏没有「提需求」按钮、库存核对样例表经输入栏文件控件送入后能算出结果卡、字标快照与标准图字节一致。入口折叠时从「更多」菜单进入；「得物」入口就是页面上的「1688 筛款」chip（`dewu-sourcing`）。截图在服务机 `dsh-tmp\smoke-out\`（`home.png`、`product-set.png`、`templates.png`），需要时 scp 回来看。
3. `node scan-tenants.mjs --since=<网关启动时间 ISO UTC>`：逐个租户（23 个真实租户 + `_template`）读 `profiles\web\cordis.patch.yml` 和 `.credentials.yaml`，按不变量判断：`agent-default-model.provider` 是 `deepseek-official`、反推工具 `baseUrl` 是 dashscope 且 `apiKeyEnv` 指向 `runtime.env` 里真实存在的变量名、全文无 `ark` / `volces`、`connection` 行若存在则注入 `webStartup` 而不是 `webRuntime`、`.credentials.yaml` 无过期的 Ark 引用；并检查最近一次启动之后的日志。`--since` 之后启动过的租户有错误行才算 FAIL，更早的只算 WARN。`firstChunkTimeoutMs` 只报告值不判错；`llm-deepseek: config: models: []` 在正常租户里也有，不是异常。
   已有的租户默认模型覆盖须先核对配置来源、线上适配器和模型目录，再用 `--expect-default-model=<tenant>:<provider>:<model>` 核对精确值。其他租户仍按 `deepseek-official` 检查。扫描只确认配置，真实对话另行验证。
4. `node smoke-func.mjs --only=deepseek,dashscope,product,classifier`，通过后再 `node smoke-func.mjs --only=image2 --paid`。**每次发布后两步都必跑**（用户 2026-10-20 已同意生图加入固定流程，约一张最小图的费用）。付费探针报 `reported failure`（厂商建单成功、轮询回报 `failed`）时，探针是直连厂商、不经过 runtime，多半是厂商偶发失败：照规则停下汇报，问用户要不要再花一张重跑（2026-11-23 重跑即 PASS）。
5. `node scan-product-jobs.mjs --hours=24 --release=<网关启动时间>`：商品套图任务失败率，发布前后各一组；只汇报数字，不单独触发回滚。发布后至少 3 个任务且失败率比之前高 30 个百分点以上才报 WARN（经验阈值）。要中文失败原因时加 `--out=<文件>`，scp 回来看。
6. `node scan-classifier.mjs --days=3`：整品识别的 `classified / unknown / badJson` 计数，**`badJson` > 0 就要汇报**。`scan-classifier` 会静默跳过读不到的文件，统计只说明实际读到的记录。

网关启动时间取 9090 监听进程的 `StartTime`（服务机本地时间，换算成 UTC 再传给 `--since`/`--release`）。商品套图真实出图**不在每次发布的固定流程里**（花钱、占 GPU、产物落在待审目录），只在用户点名时做。

**汇报格式**：先一句话「通过 / 哪几项不对」，再列失败项和原因。FAIL 时把回滚方式告诉用户（`switch-repo-root.ps1 -To <上一个 release>` 后重启网关）。

## P5 记录与收尾

在 [RELEASE-LOG.md](RELEASE-LOG.md) 按模板追加本次记录，同步台账。逐项记录尚未进入远端 main 的公告、热修和相关测试，包括来源提交、线上版本和回归状态。下次 Plan 必须重读未结项，只有远端 main 已含相同内容才结清。未经授权不推送、开 PR 或合并。服务机脚本变化按「脚本在哪里」同步，本机版本脚本留在工作站。

## 快速通道（只带一个前端小修；2026-11-24 实测，必须重启网关）

适用：线上提交到新提交之间只有文档或这一处修复，不碰服务端、上游、overlay、BC。用户明确要求「最快」才用，砍掉的核对要在记录里写明。

1. 本机 `git bundle create <文件> <线上提交>..<修复分支>`，scp 到服务机 `dsh-tmp\`，`git -C D:\hyk_sort\apps\dsh-dev fetch --no-tags <bundle> +refs/heads/<分支>:refs/remotes/local/<分支>`：只送对象，不动 dsh-dev 工作区，不用 `dev-apply`（它要求 dsh-dev 在同名分支上 ff）。
2. 一个包装脚本顺序跑：`cand-build.ps1 -Sha <40 位> -Work <新克隆目录> -LiveRel <线上 runtime> -DemoRevision text` → `cand-install.ps1` → `cand-verify.mjs`，约 3 分钟（依赖缓存命中时）。
3. 封印：真实网关目录没有 `gateway.config.yaml`，`seal-run.ps1` 会失败；用 `examples/seal-temp-gateway.example.ps1`（不传 `-OverlayNew`）：备份 → 临时副本封印 → 两次校验。
4. 切换：校验真实目录 → `switch-repo-root.ps1 -To` → 再校验。**这一步只改了配置文件，什么都没生效**：网关只在启动时读 `harness.repoRoot`，不重启的话新起的租户后端仍是旧版（2026-11-24 实测：切换后 10:36、10:40 新起的后端都在旧 runtime）。不要说「不重启也会慢慢换新」。
5. 重启网关（P3.2：9090 监听进程 → 父进程须是 `run-gateway` 的 cmd 包装 → `taskkill /F /T` 它；ConsoleAgent 几秒内拉起，实测 4620 → 26004 约 10 秒）。要先问用户：所有租户会断一下，在途生成可能被打断。不想打断就选闲时，或者不发。
6. 核对**必须在重启之后**：先 `smoke-page`，再 `release-check`（应全绿，所有后端在新 runtime）；再静态检查新旧 runtime 的目标 `client.js` 是否含这次的标志字符串。重启前跑的核对测的是旧版，不算。「N 个租户后端在另一个 release」红项的意思就是网关还没重启。
7. 更新日志走台账，写进 `release-notes-backlog.md`；修复分支要合回 main。

## 功能探针 `smoke-func.mjs`

用法：`node C:\Users\AILAB\dsh-tmp\smoke-func.mjs [--only=deepseek,dashscope,image2,product,classifier] [--paid] [--image-model=<id>] [--n=6]`，末行 `RESULT: PASS|FAIL (n)`。

- **聊天（deepseek）**：`GET https://api.deepseek.com/models`（免费）+ 一次 8 token 聊天，并检查租户默认模型 `deepseek-flash` 仍在列表里（不在就 WARN）。`smoke` 账号没有 DeepSeek key，所以直接打上游。
- **图片反推、视频反推（dashscope）**：`baseUrl` / `model` / `apiKeyEnv` 从 `_template` 租户补丁里读；文字请求 + 32×32 PNG 图片请求各一次。视频的 `video_url` 载荷没有被探测。
- **生成图片（image2）**：免费检查只能证明上游可达，**证明不了 key**，所以报 WARN；验证 key 必须加 `--paid`，用 `replyType: async` 提交一张最小图再轮询（默认模型 `gpt-image-2.5`，与代码里的 `DEFAULT_MODEL` 一致），按次计费。线上 `MONO_IMAGE_BASE_URL` 是**完整的生成接口地址**，代码用 `new URL('/v1/api/generate', base)` 拼接，探针必须用同样的规则，直接字符串相加会 404。
- **商品套图依赖（product）**：ComfyUI `/system_stats`、`/queue`、Toolbox 抠图网关有应答（根路径 404 正常）。只证明依赖在线。`PRODUCT_SOURCE_ROOT` 和 `PRODUCT_DETAIL_ROOT` 是网络盘，SSH 会话看不到，只有租户后端能访问，所以不在此检查。
- **整品识别（classifier）**：见下节。**1688 筛款（得物）**：不探测，用户说现在没人用；入口存在性仍由 `smoke-page` 检查。

2026-10-20 的参考值：聊天 0.6 s，反推文字 6.7 s / 图片 8.9 s，生图下单后 27–70 s 出图。

## 整品识别（classifier）

商品套图每张原图先用 `deepseek-flash` 判断「完整商品 / 局部特写」，两处调用：`packages/media/product-pipeline/src/cloud-main-source.ts` 的 `classifyCloudMainSource`（主图）和 `detail-order.ts` 的 `orderHatDetails`（详情图第 10 页；第一次无效答复就让整页失败）。

- **2026-10-20 的问题**：`max_tokens`（256）被思考吃光，`finish_reason=length`、正文为空，`JSON.parse('')` 报 `Unexpected end of JSON input`。真图复现：线上写法 5/10 空答复，加 `thinking:{type:'disabled'}` 10/10 正常。
- **修复（已发布）**：两处共用 `classifier-completion.ts` 的 `requestClassifierCompletion`；配置项 `angleVisionDisableThinking`（默认 false，线上在网关 overlay `bundle\product-pipeline.cordis.yml` 里设为 `true`）。**线上依赖 overlay 里那一行，新建网关策略目录时必须带过去。**
- **探针局限**：`smoke-func --only=classifier` 用合成小图，抓不到真图才触发的长思考，也不能证明修复生效；看 `scan-classifier.mjs` 发布后的真实任务，或用户点名跑真实出图。
- 判断详情图任务为什么失败，**先读任务行的 `result` 字段再下结论**（`settled.error` 只有通用文案）。`failedSources` 里的数字是页号（模特页 01/03/04/05，版式页 10/11，固定页 09）。页 05 的 `图片生成任务超时` 是上游厂商侧问题。

## 租户日志：只看「最近一次启动」

`tenants\<t>\gateway-backend.log` 跨多次启动一直追加，每次启动以一行 `=== <ISO时间> spawn on port N ===` 开头；空闲 30 分钟被网关停掉会写 `=== stopped by gateway: idle … ===`。`dsh web: http://…` 横幅每次启动出现两行，**不能**用来划分启动边界。

- 判断「是不是这次发布的问题」只看最后一个 `spawn on port` 之后的内容（2026-10-20 旧版 `release-check` 对整个文件搜错误，误报过一次 FAIL）。当 9090 与 9091 共用进程时，`release-check.ps1` 还会跳过最后一段 `spawn` 时间可解析且早于该进程启动时间的日志。
- `latest-spawn.mjs [--since=<ISO>]`：逐租户报最近一次启动是否干净，也列出 `did not activate` 警告。
- 日志被租户后端占用，读它要用共享读取（`[IO.File]::Open(path,'Open','Read','ReadWrite')`），读取失败必须算 FAIL，不能吞掉。

## 商品套图真实出图（只在用户点名时做）

触发只有 Agent 工具 `product_set`（→ RPC `productPipeline.start`），没有 HTTP 路由；页面按钮只是把 `请制作商品套图：<路径>\n生成范围：…（range=…）` 填进聊天输入框，要发出去、由 Agent 自己调用工具。需要一个有 LLM key 的租户（`smoke` 没有；2026-10-20 用管理员租户 `jalen`）。

- **样本**：`型麦-得物-品牌/【原图】-待制作/测试111棒球帽`。**绝不能拿真实商品的 `relativePath` 去测**，发布会覆盖该商品已有的主图/SKU/详情。
- **范围**：`main|sku|main-sku|images|all`。主图是付费云端生成（`gpt-image-2-vip`、2K medium，并发 2），每张原图 1 次；`onlyMain: ['<不带扩展名的文件名>']` 可限定 1 张。SKU 在本地 GPU 合成，不计费。详情图第一次**只能整套出**，整套不完整就一张都不发布。
- **痕迹**：每次带详情页的真实运行让该租户该模板的 `product_template_usage` 计数 +1；输出落在待审目录 `P:\团队空间\包罗\【Agent生成导出-待审】\<商品>-AI`，**Agent 不能删除，跑完要把路径告诉用户由用户删**；另外留下租户 `product_jobs.json` 里一行任务、一个聊天会话和若干 DeepSeek token。
- **拆成两次发送是有意的**：先 `main:` 再 `images`，模型若漏掉 `onlyMain` 只会多做主图。
- 工具（`scripts/real-run/`，都由 `pset-run.ps1` 携带一次性登录链接启动；它需要 `DSH_GATEWAY_DATA`，用法见脚本头注释）：`pset-explore.mjs` 只读；`pset-send.mjs <link> <out> main:<原图名>[:dry]|images[:dry]` 走真实界面选中样本并填入草稿；`pset-watch.mjs <sinceEpochMs> <maxMin>` 轮询任务状态（`partial-success` 它也报 PASS，要自己看 branches 里有没有 `failed`）；`pset-inspect.mjs <since> [--out=file]` 打印任务行；`scan-templates.mjs [--days=30]` 统计同事真正在用的模板。
- **真实发送被分类器拦过两次**，用户的选择是**自己在终端执行命令**。`pset-run.ps1` 和脚本写入服务机都会被防护钩子拦，先让用户放行。

**致命坑：绝不能往聊天输入框里打换行，回车就是发送。** 2026-10-20 演练时 `keyboard.type('\n…')` 真的把任务发了出去，且丢掉了 `onlyMain` 限制，1 张主图的演练变成 7 次付费生图。`main:` 模式的追加文字必须与草稿同一行、用空格连接。`:dry` 演练做完所有步骤和草稿核对但绝不点发送；真正发送前必须先演练一次，演练后用 `pset-watch.mjs` 确认没有新任务行。

界面写法：左侧是品牌目录树，要逐级点开 `型麦-得物-品牌` → `【原图】-待制作`，筛选框只搜当前这一层；范围单选里是全角加号 `主图＋SKU`；详情模板列表先显示「正在加载模板…」，要等出现单选项再读；模板单选项没有 aria-label，按名字取。判断一次真实运行是否健康，要同时看任务终态、`branches[].failedSources`、待审目录里文件的修改时间。

## 已知坑

- 2026-12-13 正式机的 `gateway.config.yaml` 使用 UTF-8 JSON。先用 `[IO.File]::ReadAllText` 读取，现用 `switch-repo-root.ps1` 调用 `switch-runtime.mjs` 处理 JSON 或单行 YAML。JSON 切换和回滚都要备份，确认旧路径唯一且位于 `harness.repoRoot`，只替换该路径，校验暂存配置和封印后原子换入，再校验并重启。服务机 `dsh1213-cut.ps1` 固定了当次路径和默认值，不可直接重跑。

- `smoke-page.ps1` 必须带数据根环境变量（脚本里已设置），否则 CLI 会把 `users.yaml`、`login-links.json` 写进网关 release 目录；脚本带保险：发现这两个文件就拒绝继续。
- 登录链接落在 `/__gw/link` 页面，要点一次「以 smoke 的身份登录」按钮才算登录（脚本已处理）。
- 页面噪音可忽略：`manifest.webmanifest` 302、扩展 `runtime.lastError`、租户日志 `managed-workspaces audit rejected 1 record(s)`。
- 租户后端直接访问会 401，不要绕过；新建账号没有 DeepSeek key，不要用 smoke 做聊天来回的测试。
- 违禁检测步骤会在输入框草稿里留下「请检测以下商品是否违规：」且刷新后还在，后面任何要往输入框放内容的探针都必须先清空草稿。
- 终端输出中文是 GBK 乱码，脚本输出已尽量 ASCII；中文原因写进文件再 scp 回来看。
- `cand-verify.mjs` 写入的来源记录里 `branch` 是写死的旧值，不要当成实际分支。
- 服务机上留着上一次事故的一次性脚本（`post-restart.ps1`、`ark-probe.mjs`、`dsh-fairwhale-postrestart.ps1` 等），关键字写死、Ark 已退役，别当成现成的核对手段。
- **「1 images per run is not available」**：先对比 Console 角色 overlay 与 runtime 的 `IMAGE2_*` 词表；修法是在 Console 删掉多出的取值和对应「每日上限」后重启受影响的租户后端，或发布带这些取值的 runtime。

## 已知盲区

1. `release-check` 只看**当前正在运行**的租户后端，租户是按需启动的；`scan-tenants` 补上了全租户的配置不变量，但没跑过的租户不会有新日志。
2. `smoke-page` 只用 `smoke` 一个租户登录，抓不到别的租户自己的配置覆盖问题。
3. `smoke-func` 之外没有任何核对会发真实模型请求；真图上的行为差异只能靠 `scan-classifier` 或真实出图发现。
4. 角色 overlay 里的非法取值不会让任何现有核对变红（见「已知坑」第一条的症状）。

## 待建

- 发布前自动化 `git cherry -v` 报告（现在是手工一条命令，见 P1.2）。
- 发布后 24 小时的租户日志持续错误率观察脚本。
- 视频反推 `video_url` 载荷探针。
- 把角色 overlay 取值与 runtime 词表的对比做成只读脚本（P1 探针第 4 问现在靠人工）。

## 维护规则

- 每次发布后、每次新增或修改探针后，**当场**更新：流程变化改本文件，发布事实写 `RELEASE-LOG.md`，延后的更新日志写台账。不要等用户提醒。
- 改脚本在本目录改，再按「脚本在哪里」同步到服务机；不要只改服务机上的副本。
- 入口清单以 `scripts/verify/smoke-expect.json` 为准，产品新增或改名入口时同步改。
- 发现本文和脚本实际行为对不上时，以脚本为准并立刻修正本文。
- 新文件里不要出现 `verify-concrete-terms` 禁用的那个词；来源记录文件在运行时的名字用拼接写法（见 `cand-verify.mjs`）。
