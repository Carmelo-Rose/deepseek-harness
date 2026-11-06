---
name: dsh-release
description: 把 DeepSeek_Harness 的某个提交发布到 AILAB 服务机的正式环境（:9090，Baoluo release 目录），并在用户重启网关后按固定顺序核对。当用户说"发布正式环境/发布到服务机/上线/切正式/核对线上/验收线上/发完帮我检查"时使用。包含构建、封印、切换 repoRoot、重启后的服务器侧核对、页面核对、功能探针和脚本清单。
---

# DSH 正式环境发布与核对

线上 :9090 不是 `deepseek-harness` 目录，而是 `D:\hyk_sort\releases\` 下的 Baoluo release 目录。`promote-prod.ps1` 已废弃，不要用。

服务机 `AILAB@192.168.1.198`（SSH 密钥 `~/.ssh/id_ed25519`）。**ssh/scp 用 PowerShell 执行**；复杂命令一律「写 .ps1 → scp 上去 → ssh 执行」，不要嵌套引号，不要 `| more`（会卡死）。短的只读脚本可以不落盘：转 UTF-16LE base64 后 `ssh … "powershell -NoProfile -EncodedCommand <b64>"`，输出末尾的 `#< CLIXML` 进度噪音忽略即可。

## 脚本在哪里

所有脚本的源码在本目录 `scripts/`，运行位置是服务机 `C:\Users\AILAB\dsh-tmp\`（**平铺，不分子目录**，脚本之间按这个路径互相调用）。改了脚本之后同步到服务机：

```powershell
Get-ChildItem .agents/skills/dsh-release/scripts -Recurse -File | Where-Object { $_.FullName -notmatch '\\examples\\' } |
  ForEach-Object { scp -i ~/.ssh/id_ed25519 $_.FullName "AILAB@192.168.1.198:C:/Users/AILAB/dsh-tmp/$($_.Name)" }
```

服务机上的 `.ps1` 必须是**纯 ASCII**（服务机把无 BOM 的 .ps1 当 GBK 读，中文会乱码）；Windows 上的 Node 脚本用 `process.exitCode = …`，不要在有未关闭的 fetch 句柄时调用 `process.exit()`（libuv 断言，退出码 9）。

| 目录 | 内容 | 是否只读 |
|---|---|---|
| `scripts/verify/` | 重启后核对：`release-check.ps1`、`smoke-page.ps1`（+`.mjs`、`smoke-expect.json`）、`scan-tenants.mjs`、`latest-spawn.mjs`、`smoke-func.mjs`、`scan-product-jobs.mjs`、`scan-classifier.mjs`、`scan-templates.mjs`、`classifier-real.mjs` | 只读；`smoke-func --paid` 与 `classifier-real` 会调用外部接口，前者生图计费 |
| `scripts/release/` | 发布：`dev-apply.ps1`、`dev-head.ps1 -Installed <提交>`（只读，看 `dsh-dev` 比已装候选多了什么）、`check-release-notes.mjs --repo <目录> --live <线上 release 目录>`（只读，逐条比对已发布的更新日志）、`cand-build.ps1`、`cand-install.ps1`、`cand-pack.mts`、`cand-assemble.mjs`（`cand-install.ps1` 调用；bundle 版本沿用线上 bundle 自己的版本，安装脚本自动找线上 `tarballs\` 里唯一的 `baoluo-deployment-bundle-*.tgz`，2026-10-21 起不再写死 1.0.1）、`cand-assemble-fb.mjs`（含 feedback-ledger 的另一条装配路径，热修包装脚本 `rel-install` 用）、`pin-vitest.cjs`、`cand-verify.mjs`、`seal-cand.mjs`、`seal-run.ps1 -Src -Rt -Gw [-LiveRt]`、`switch-repo-root.ps1` | **写操作，需要用户的发布命令**（`dev-head.ps1`、`check-release-notes.mjs` 只读） |
| `scripts/release/examples/` | 2026-10-20 热修发布的三个包装脚本（`rel-install.example.ps1`、`overlay.example.ps1`、`switch.example.ps1`）。里面的 release 名和提交号都是 `<...>` 占位符，复制后改成本次的值；占位符没改完脚本会拒绝运行 | 写操作 |
| `scripts/real-run/` | 商品套图真实出图工具（`pset-*`），见下文「商品套图真实出图」 | **会发起真实任务、会为已有用户生成一次性登录链接，只在用户点名时用** |

## 硬规则

1. 没有用户明确的正式命令，不碰 :9090、`D:\hyk_sort\releases\`、`D:\hyk_sort\dsh-lan`。
2. 防护钩子会拦截。被拦就让用户在**自己的终端**执行放行命令（30 分钟有效），不要自己创建或绕过放行文件。
3. **重启网关只能用户在 Baoluo Console 里点。** Agent 没有也不该使用管理员登录态。
4. 只读核对不需要放行，可以随时跑。
5. **任何一步核对 FAIL 就停下汇报，不要自己回滚。** 汇报里给出回滚方式，由用户决定。
6. 自动模式的权限分类器可能拦下付费请求或真实发送。被拦就停下让用户决定或由用户自己在终端执行，不要换命令绕过。
7. 密钥只读不印：脚本从 `runtime.env` 取 key，输出里一律替换为 `<redacted>`；自己写的临时命令同样不得输出密钥值。

## 正式配置：每次发布保留

正式配置属于部署，不随 DSH 默认配置启用。发布前从正在运行的 `tenant-runner` 确认网关策略目录，核对 `D:\hyk_sort\dsh-lan\config\gateway.config.yaml` 的 `harness.repoRoot` 与 Baoluo Console 项目文件中 `dsh-gateway` 的 `cwd`；候选目录名不能代表当前线上选择。

正式网关的 `tenant.cordis.patch.yml` 保留以下覆盖；基础 Web composition 已挂载 `ui-feature-request`，此处启用同一个插件：

```yaml
- id: ui-feature-request
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    credentialRef: GITHUB_FEATURE_REQUEST_TOKEN
```

`GITHUB_FEATURE_REQUEST_TOKEN` 由 `D:\hyk_sort\dsh-lan\config\runtime.env` 提供，启动网关时加载并传给租户后端。仓库只记录凭据引用，密钥值留在服务机；检查凭据存在和目标仓库读取结果时不得输出密钥。仅复制上述 YAML 而缺少凭据，入口仍会隐藏。插件的配置与失败处理见 [ui-feature-request](../../../packages/client/ui-feature-request/README.md)。

封印前核对候选网关包含上述覆盖、既有共享及角色策略得到保留、正式启动环境包含该凭据引用。安装后的商品套图目录必须包含 `hat-fairwhale-v1`（正式）与 `scarf-fairwhale-v2`（正式）；旧 `scarf-fairwhale-experimental-v1` 保留供历史任务调用但不列入选择器，并通过模板清单与资源校验。网关策略有改动时创建新的网关目录，与候选 runtime 一起封印，再切换 Console 的 `cwd` 和 `harness.repoRoot`。

重启后用 `smoke` 成员账号核对帽子位于正式区、围巾位于正式区、两者九张预览能加载，以及“提需求”入口和表单可用。检查入口不提交真实 GitHub Issue，也不触发付费出图；完整生成或真实提交需要对应的明确任务授权。`smoke-page` 已覆盖正式区、两套各九张预览和表单；只填写测试草稿并关闭，不提交 Issue。

## A. 发布（只在用户下了发布命令后做）

0. **更新日志核对（构建前必做）**：更新日志是打进客户端 bundle 的 `packages/client/ui-release-notes/src/notes/release-notes.json`，不跟服务器走，发布后再补就得再发一次。**已发布条目一律冻结**：构建前先在候选 clone 上跑 `node C:\Users\AILAB\dsh-tmp\check-release-notes.mjs --repo <候选 clone> --live <线上 release 目录>`（线上目录取 `release-check.ps1` 的 `repoRoot`，不是候选目录）。任何 `CHANGED` / `MISSING` / `RETROACTIVE` 都停止发布，先把改动移到下一个未发布条目。脚本里 `OK` 的 id 已经在线，不能改；`PENDING` 的条目还未发布，可以继续修改，把本次发布的内容并进这一条（id 取发布当天日期，未发布期间可改）；没有任何 `PENDING` 时新增一条 id 晚于线上最新的条目。`cand-install.ps1` 和热修模板会在安装前自动再跑同一检查，手动这步用于提前发现。新条目 id 必须晚于线上最新 id；同一天第二次发布不要新建同日条目，内容并入下一次新增条目。起草规则 = 每版 3–5 条、分「新功能 / 改进 / 修复」、大白话只写用户看得到的业务功能（不写 PR 号和实现）、`confirmed: true`；`en` 可省（schema 里是可选项，缺省回退中文）。把草稿给用户确认，确认后写进该文件并随发布提交一起构建。没有用户确认不要写入，也不要跳过这一步直接构建。
   - **内容少的发版（2026-11-06 用户定的规则）**：这次只是小改动、而线上最新条目已经发布时，**不新增条目，也不回写已发布条目**，把内容留到下一个新增条目里一起写。曾提议「写进上一版」被否：已发布的 id 对已点过「知道了」的用户不会再弹，补进去等于没人看见，还会被 `check-release-notes.mjs` 判成 `CHANGED` 拦住发布。
   - **新功能验收和日常探针**：逐项梳理本次发布相对线上的新增和修改功能（包括热修提交），为每项确定可观察的验收结果及执行方式。本次重启后实际验证功能的关键路径，记录结果和发现的失败；不能执行的写明原因和未验证范围，不得视为 PASS。涉及付费、生成实际产物或提交外部数据时，遵守本文件已有的授权范围。
   - **探针跟着功能走**：同一份变更清单逐项检查以下问题，并在本次发布记录写明结论（包括检查后确认为无）。为新增功能增加可重复的日常探针，检查实际关键路径及可观察结果，避免只检查入口存在；将探针加入重启后固定核对步骤，并在本次发布运行，之后每次发布继续运行。确实无法安全、稳定地自动检查的部分，记录原因、替代核对方法及未覆盖范围；需要额外授权的检查不得擅自执行。
     1. **有没有新增或改名的入口？** 有 → 改 `scripts/verify/smoke-expect.json`，并同步到服务机。否则新入口消失了 `smoke-page` 也照样 PASS。
     2. **有没有新接的上游或新 key（生图、视频、识别等厂商）？** 有 → 给 `scripts/verify/smoke-func.mjs` 加探针。否则 key 过期了照样 PASS。
     3. **有没有新的必填配置项？** 有 → 给 `scripts/verify/scan-tenants.mjs` 加不变量。否则某个租户配错了查不出来。
     改入口清单、探针或不变量的改动，尽量和功能放在同一个 PR/提交里；发布前核对候选使用的是更新后的脚本，按「脚本在哪里」同步到服务机。
   - 反过来，探针**失败**的那类（入口被删/改名、上游被换掉）会直接报错，到时改清单或探针即可，不用预先排查。
1. 确认要发的提交（默认当前分支 HEAD）。**发布前先查线上漏掉的热修**：`git cherry -v <新提交> <线上 release 的提交>`，标 `+` 的是「线上有、新提交没有」的提交，直接从 main 打包会把它们弄丢（2026-10-14 的 image2 回归就是这样）。服务机没有 GitHub 凭据，代码要 bundle + scp 到服务机 `D:\hyk_sort\apps\dsh-dev`（脚本 `dev-apply.ps1`、`dev-head.ps1`）。先看 `dsh-dev` 的 HEAD 和 `D:\hyk_sort\releases\` 里是否已经有这个提交的候选目录（名字形如 `baoluo-dsh-runtime-<日期>-dev<sha>`），有且装好就复用，不要重建。
2. 构建 → 安装 → 校验（都在 `C:\Users\AILAB\dsh-tmp\`）：`cand-build.ps1 -Sha <sha> -Work D:\hyk_sort\apps\dsh-cand-<sha>`、`cand-install.ps1 -Work <同上> -Rel <新 release 目录> -LiveRel <线上 release 目录>`、`node cand-verify.mjs`。约 7–10 分钟，BelowNormal 优先级；长任务用后台执行。安装如果被中断，必须 `rmdir /s /q node_modules` 后整装一次，并对比 tarball 条目与已装文件。`npm` 在安装时报 `null (reading 'children')`，是种子 lock 里丢了嵌套的 vitest，给 `overrides` 钉住线上 runtime 的 vitest 版本。
3. **封印（必做）**：先完成上面的正式配置核对。网关启动会校验 `<repoRoot>\management\release.json`，缺了或字节对不上就拒绝启动。
   在构建克隆目录里运行：`node --import tsx/esm C:\Users\AILAB\dsh-tmp\seal-cand.mjs <克隆目录> <候选 release 目录> <网关策略目录>`，
   或直接跑包装脚本 `seal-run.ps1 -Src <克隆目录> -Rt <候选 release 目录> -Gw <网关策略目录> [-LiveRt <当前线上 release，用于对照>]`（封印后顺带做两次只读校验）。网关策略目录取 `tenant-runner` 命令行里 `--patch <目录>\tenant.cordis.patch.yml` 的 `<目录>`，**不是** `dist\tenant-runner.js` 所在目录：线上程序跑在 `apps\baoluo-console\gateway`（`dist` 可能被单独重建），策略目标在 `releases\baoluo-gateway-*`，用前者校验会误报 `file changed after export`。策略需要修改时使用核对过的新候选网关目录。`features.yaml` 不在封印的 `policyFiles` 范围内，只会复制进 runtime 的 `management\`；只是新增功能声明时，复制一份网关目录加声明、用它封印，封印结果同样能通过原目录校验，线上策略路径不必改（2026-11-05 做法，来源目录 `baoluo-gateway-20261105-a32cc312912`）。新包含输入框入口的插件必须先声明，否则封印报 `management coverage: declare business features for ...`。声明后插件默认值不变，成员不会看到，但 `reconcileCapabilities` 会把新功能默认授给 admin 角色。
   封印后用 `node scripts\verify-management.mjs <rt> <gw> D:\hyk_sort\dsh-lan\config\gateway.config.yaml` 对线上配置再校验一次。封印后不要再改候选目录或网关策略文件。
4. 切换。**先看 `state/tenant-deployments.json`：现在全部租户都有显式分配（2026-11-05 共 104 条），只切 `repoRoot` 会让所有租户启动失败（`legacy CLI mapping requires sourceCli`），所以不能再单独用 `switch-repo-root.ps1`。** 流程：
   - 网关运行时：复制 `scripts/release/examples/prepare-registry.example.mjs`，改掉目录名、release id、修订号和分配数量后在服务机运行。它只写 `dsh-tmp`，生成候选分配表和切换计划，并用运行中网关的解析器验证两次启动解析。正式 release 不带 `sourceCli`（`cli` 就是新 CLI），灰度记录保留原目标、只把 `sourceCli` 改成新 CLI；已有 id 不改，新建 id。
   - 同时核对 `config\model-control.env` 的 `DSH_MODEL_DEFAULT_RELEASE`：Console「发布到全部」用它，值过期会把全部租户指向旧 release 导致起不来，切换时一起改成新正式 release。
   - 用户在 Console **停止** `dsh-gateway` 后：复制 `examples/switch-registry.example.mjs`，填入计划哈希并运行。它确认进程已退出、持发布锁、备份配置和违禁检测报告、原子替换分配表、`repoRoot` 和 `model-control.env`。然后运行 `restart-model-control.ps1`，让 `BC Model Control` 读到新值。
5. 告诉用户在 Console **启动** `dsh-gateway`，并给出回滚方式：停网关，从 `D:\hyk_sort\backups\dsh-release-<日期>-<sha>` 恢复 `tenant-deployments.json`、`gateway.config.yaml`、`model-control.env` 和违禁检测报告，重启 `BC Model Control`，再启动网关。只改回 `repoRoot` 不够。

### 常规发布的坑（2026-10-21 常规发布，全程约 15 分钟 + 重启）

- **更新日志会被测试锁死**：`ui-release-notes/tests/notes.client.spec.ts` 和 `overlay.client.spec.tsx` 写死了最新条目的 id 和文案，加新条目必须同步改这两个测试，再跑 `npx vitest run packages/client/ui-release-notes`。三个分组都是必填数组，没内容就写 `[]`（界面上空组不显示标题）。用户偏好：只写中文；「不要哪一条」是指删掉那一条，不是删掉整个分组。
- **已发布的更新日志不能回写**：2026-10-21 发布之后补进 10-21 条目的 3 条新内容，会让下一次从 main 发版改写线上历史，已点过「知道了」的用户也不会再看到这 3 条。已发布 id 一律冻结，新内容进下一个未发布条目；A.0 的 `check-release-notes.mjs` 会拦。
- **更新日志不在前端入口文件里**：在 `node_modules\@deepseek-ai\dsh-client-ui-release-notes\lib\client.js`，所以新包的入口 `index-*.js` 文件名和线上一样是正常的；核实时搜这个文件里的日期。
- **cand-install 每次都会踩 vitest 坑**（10-20、10-21 连续两次）：npm 报 `Cannot read properties of null (reading 'children')`。release 目录里只剩 `package.json`、lock、`tarballs`，没有 `node_modules` 时，写一个续装脚本（`pin-vitest.cjs` → `npm install` → `cand-verify.mjs`）改写死的名字续装，约 2 分钟。`npm warn allow-scripts 6 packages` 历次都有，不是新问题。
- **先看线上有没有别人挂着没重启的发布**：`release-check` 输出的 `repoRoot` 如果不是 9090 进程启动时的那一套、封印报 `file changed after export`、租户后端在 "another release"，多半是另一个会话已经切好但没重启。10-21 碰到的是另一套网关目录（Console `projects.yaml` 的 `dsh-gateway` cwd 已指过去，runtime 只是上一版的复制品）。这种情况新 runtime 要**对着 Console 里配的那个网关目录**封印，不是当前进程用的那个，并告诉用户这次重启会两套一起生效。
- **防护钩子**：本机写出的脚本只要出现 `dsh-lan` 字样就会被拦，只读命令也一样。封印只碰 `releases\`，脚本里不要写配置路径；`verify-management` 对线上配置的校验和 `switch-repo-root` 等用户放行后一起跑（放行 30 分钟有效，被拦就停下等用户，不要拆字符串绕过）。
- **回滚要分层说清楚**：只退 runtime = `switch-repo-root.ps1 -To <上一个 runtime release>`；如果这次重启同时带上了别的会话切好的网关目录，要连网关一起退，还得把 Console 里 `dsh-gateway` 的 cwd 改回上一个网关目录，runtime 也改回与之配套的那个。具体目录名以 `release-check.ps1` 当时输出和发布记录为准，不要抄旧的。

- **Console 停止后核对进程身份**：如果端口的 PID 和启动时间都不变，先检查是否由独立计划任务持有该进程，避免把未停止当作停止后自动重启。默认仍由用户在 Console 操作；一次明确的代停授权仅适用于本次核对过的任务和旧网关。
- **平台限定包保留为可选依赖**：`cand-assemble.mjs` 通过候选源码的 `packedManifest` 和 `acceptsNpmPlatform` 读取 tarball 的 `os` / `cpu`，兼容包放入 `dependencies`，其他包放入 `optionalDependencies`，两组都使用本地 tarball。调用需第四个参数 `<构建源码目录>`，由该目录的 `tsx` 执行；不要用 `--force` 绕过平台检查，也不要省略正式环境需要的可选原生包。
- **灰度启动映射随正式路径核对**：存在 `state/tenant-deployments.json` 时，正式 CLI 或网关目录变更会影响已有灰度记录的 `sourceCli` 和固定补丁源路径。保留已发布灰度的 CLI、目标补丁、摘要和模型策略，创建匹配新源路径的发布记录，验证默认租户及灰度租户的两次启动解析。旧网关停止后才持发布锁、核对原 revision 和文件摘要并切换 registry；同时备份检测报告存储。新版报告含主表字段，回滚旧 runtime 时不能继续使用含新版报告的同一份存储。
- **显式正式租户也要迁移**：registry 中指向旧正式 release 的显式分配需要改指新正式 release；只保留原 CLI 会让这些租户继续运行旧版本。没有实际目录的历史分配保留并标明无法启动验证。
- **启动路径以实际启动链为准**：Console 的 `cwd`、计划任务、PowerShell 启动脚本及 CMD 包装脚本可能各自引用网关目录；发布前逐一核对，切换时统一，保留旧值用于回滚。封印不一致时准备新的 runtime 和网关目录，不改写正在使用的 runtime 或旧封印。
- **发布记录 2026-11-05（`a32cc312912`，runtime `baoluo-dsh-runtime-20261105-deva32cc312912-release`，封印 `6d3dccfc`，分配表修订号 51，14:30 启动）**：相对 `ddc51111dd3` 多 1035 个提交。新入口：库存往来核对，默认关闭，声明进 `features.yaml`，admin 默认可见；`smoke-page` 已加「成员看不到」和「违禁检测文件夹入口」两项探针。新上游或新 key：无。新必填配置：无；SKU 依赖既有 `angleVision*`，`{{cwd}}` 已退役（租户补丁和角色覆盖扫描为 0）。未生效：MINISO 字标（线上 overlay 没有 `logoReferences` / `logoPlacements`）、1688 / 得物桥接补丁（`dewu-bridge\bridge.py` 仍是 9 月版本）。未实际验证：SKU 按 logo 分款和部分成功展示（要真实出图）、工作区排序迁移（只有单测）。功能声明已合进 `baoluo-console`（#15）。
- **发布记录 2026-11-05 字标单独上线（同提交 `a32cc312912`，runtime `…-minisologo`，网关 `baoluo-gateway-20261105-minisologo`，封印 `c2f149fe`，分配表修订号 52，15:16 启动，备份 `D:\hyk_sort\backups\dsh-release-20261105-minisologo`）**：只改配置，两份 overlay 都加了 `logoReferences` 和 `logoPlacements`（两处都挂 `product-compliance` 行，没确认哪份生效），标准图在 `D:\hyk_sort\data\product-compliance\logo-standards\miniso-wordmark.png`，读不到会让整个违禁检测插件激活失败。覆盖配置：复制线上 runtime（去掉 `management\`）+ 新网关目录 + 重新封印 + 新 release 记录的 `policyRoot` 和 7 个补丁目标都改到新目录。字标配置还没进 `baoluo-console` 源码。这次的网关目录随后被商品表格那次接替，下次封印用下一条的目录。灰度租户 `test` 走固定策略目录，不带字标。探针：`smoke-expect.json` 的 `logoStandards`，`smoke-page` 核对字标快照晚于后端最近一次启动。开发侧合成主图实测（真实 `deepseek-flash`）：旧购物袋有字标 5/5、无字标 2/5；移动并放大能准确报出；接近的错红色 2/2；**蓝、黑、洋红 0/6 查不出**（疑似像素比对不匹配后转模型复核，而模型指令不判颜色，代码问题）；正确 Logo 0/3 误报。线上还没跑过真实商品图的字标检测。主图坐标来自仓库示例，已由用户确认。
- **发布记录 2026-11-05 商品表格路径（同提交 `a32cc312912`，runtime `baoluo-dsh-runtime-20261105-deva32cc312912-workbook`，网关 `baoluo-gateway-20261105-workbook`，封印 `6d1e15ce`，分配表修订号 53，备份 `D:\hyk_sort\backups\dsh-release-20261105-workbook`）**：只改配置。两份 overlay 都加了 `masterWorkbookPath`，默认 `D:/hyk_sort/data/product-compliance/名创爆款.xlsx`，`PRODUCT_COMPLIANCE_MASTER_PATH` 仍可覆盖。字标配置保留。**下次封印来源必须用这个网关目录**，否则字标、库存核对声明和商品表格路径都会丢；这些配置还没进 `baoluo-console` 源码。灰度租户 `test` 仍走固定策略目录，不读这张表。正式 release id 是 `prod-a32cc312-workbook`。17:58 启动。`smoke-page` 的字标快照检查会失败：快照是不可变附件，第一次写入后修改时间不变，不能用来判断这次有没有重新加载。
- **发布记录 2026-11-06（`cf4fa08eddb`，runtime `baoluo-dsh-runtime-20261105-devcf4fa08eddb-release`，网关目录沿用 `baoluo-gateway-20261105-workbook`，封印 `21a2b0ad`，分配表修订号 54，正式 release id `prod-cf4fa08e-release`，灰度 `canary-model-storage-cf4fa08e`，备份 `D:\hyk_sort\backups\dsh-release-20261105-cf4fa08e`，09:13 启动）**：相对 `a32cc312912` 多 9 个提交，没有漏掉的热修。纯代码发布，策略不变；用户同意不新增更新日志条目。内容：库存往来核对默认挂载（去掉 bundle 里的 `disabled: true`，对成员开放，用户 2026-11-06 决定）、一次最多 10 个库存表、期初库存和单价；违禁检测识别面料页系列名和右下角淡色 AI 标识。新上游或新 key：无；新必填配置：无（`maxWorkbooks` 默认 10）。分配表迁移用 `prepare-registry` / `switch-registry` 模板（103 条正式 + 1 条灰度，28 个有目录的分配双解析通过，76 个无目录静态保留）。
  - **上线后发现的缺陷（已热修）**：库存核对点开后报「无法完成计算，请重试或刷新页面」（错误码 `unavailable`，只出在客户端：懒加载分片或 Worker 没起来；Worker 内部的失败会显示成别的提示）。原因：构建产出了 `lib/client.worker-script.js`（973 KB，内含读 xlsx 的 Worker），但 `ui-inventory-reconciliation/package.json` 的 `files` 白名单只有 `lib/client.js`，`pnpm pack` 没带上它，线上 runtime 里没有。上一版该插件是 `disabled: true`、`dsh-dev` 和 e2e 用未打包目录，所以一直没暴露。热修 = 把候选克隆里的同名文件复制进线上 runtime 对应包的 `lib\`（哈希 `3C604DA9…`），只加一个文件；之后封印仍通过，租户不用重启就能加载。**源码侧修复**：`files` 加 `"lib/client.*.js"`，已由 `be0250e4bfa` 合入 main（`packages/client/ui-inventory-reconciliation/package.json` 的 `files` 白名单）。
  - **新增防线**：`cand-verify.mjs` 第 3b 步扫描所有已装客户端包，`require.async("./client.*.js")` 引用的分片必须存在；`smoke-page` 的库存探针从「成员看不到」改成「成员真实选样例 xlsx 并算出结果卡」（样例 `scripts/verify/inventory-reconciliation.xlsx`，服务机落在 `dsh-tmp\` 平铺）。
  - **`smoke-page` 字标探针已修**：旧写法比较快照修改时间与后端启动时间，快照是不可变附件，重启后必 FAIL；现改为快照内容必须与配置的标准图字节一致。
  - **探针串扰**：违禁检测步骤会在输入框草稿里留下「请检测以下商品是否违规：」，且草稿刷新后还在，后面任何要往输入框放内容的探针都必须先清空草稿。
  - **`release-check` 的 seal 检查**：这次取到的是默认网关目录，没有再误报；上一次误报是因为灰度租户 `test` 的进程排在前面。
  - 重启后核对：`release-check` PASS（5 个租户后端都在新 runtime）、`smoke-page` PASS、`scan-tenants` 29 个租户 0 FAIL、`smoke-func` 非付费 PASS、付费生图 `gpt-image-2.5` 33 秒出图 PASS。`scan-product-jobs`（发布前后都是 0 个任务）和 `scan-classifier`（近 3 天没有真实样本）没有数据，只能说没有坏信号。库存核对的真实业务数据（用户自己的库存表）未验证，只验证了样例表。
- **稀疏 worktree 不能提交**：`git sparse-checkout` 的 worktree 里 lefthook 的 whitespace 和 vendor manifest 检查会失败，改发布文档要用完整 worktree，并在确认提交成功后才能删 worktree。
### 热修发布（只送几个修复提交，不带 main 上还没发过的提交）

2026-10-20 整品识别修复的做法，从决定到切换约 12 分钟：

1. 本机临时 worktree：`git worktree add --detach <短路径> <线上 release 的提交>`，`core.longpaths=true`（路径太长会 `Filename too long`）；`git cherry-pick` 只挑修复提交，再补一个更新日志提交。用完 `git worktree remove --force`，并留一个本地分支指向发布提交，方便以后对账。
2. bundle + scp 到服务机 `dsh-dev` 的同名分支，再 `cand-build.ps1`（约 4 分钟）。
3. 服务机上依次运行三个包装脚本（示例在 `scripts/release/examples/`，复制到服务机后把 `<...>` 占位符改成本次的值；`rel-install` 里还会调用 `cand-assemble-fb.mjs` 和 `pin-vitest.cjs`）：`rel-install-*`（打包 → 用线上 lock 做种子装 → 钉 vitest 版本 → `npm install` → 校验 → 封印）；`overlay-*`（给网关 overlay 加一行配置，**必须在封印之前做**，先备份）；`switch-*`（校验封印 → 只改 `repoRoot` → 再校验 → 确认网关进程号没变）。
4. overlay 为什么要在封印前改：封印覆盖策略文件。线上上一版的封印在一次手改后其实已经对不上（`verify-management.mjs` 报 `file changed after export`），网关照常跑，因为网关启动时不校验封印——不要依赖这一点。旧 runtime 遇到不认识的新配置项会忽略（配置 schema 非严格），所以 overlay 先改、runtime 后换，不影响回滚。
5. **热修必须同步回 main**，否则下次从 main 打包的发布会把修复弄丢；更新日志写进 main 的**下一个未发布条目**，已发布的 id 一律不改（构建前用 `check-release-notes.mjs` 比对，见 A.0）。

## B. 核对（用户说"已重启"之后，或随时只读检查）

**主 Agent 先完成第 1 项；通过后，主 Agent 跑第 2、3 项，同时可将第 5、6 项分别派给子代理并行执行。** 页面检查完成后才扫描租户启动日志。主 Agent 汇总并核对页面、租户和两项统计的输出；都完成且没有 FAIL 后，依次执行第 4 项非生图探针和付费生图。并行组内任一项 FAIL 时不启动后续步骤，收集已启动工作的结果并汇报；无法取得结果或读取失败时标为未验证，不得当作 PASS，也不启动付费生图。

1. `release-check.ps1`：9090/9091 同一个进程在监听、封印校验通过、所有在跑的租户后端都在配置的 release 上、前端 bundle 含 `ModeChip`、近 20 分钟写过的租户日志里**最近一次启动之后**无模块/封印报错、HTTP 302/200。末行 `RESULT: PASS` 或 `FAIL (n)`。
2. `smoke-page.ps1`：用专用账号 `smoke`（member 角色）的一次性登录链接，在服务机上用无头 Chrome（Playwright）登录，检查七个入口（生成图片、商品套图、商品违禁检测、1688 筛款、图片反推、视频反推、口播去停顿）都在、没有未捕获异常、不是停在登录页。打开商品套图设置，按 `smoke-expect.json` 的 `productSetFolders` 逐级进入目录，等待实际货号列表至少出现一项；目录缺失、加载失败、空列表或超时均为 FAIL，不发起任务。入口折叠时从「更多」菜单进入。随后选择详情图，核对 `formalTemplates` 中的正式模板及各九张预览，再核对「提需求」表单，不提交 Issue。期望入口和目录写在 `smoke-expect.json`；产品新增/改名入口或目录时同步改这个文件。截图在 `C:\Users\AILAB\dsh-tmp\smoke-out\` 下的 `home.png`、`product-set.png`、`templates.png` 和 `feature-request.png`，需要时 scp 回来看。「得物」入口就是页面上的「1688 筛款」chip（功能 id `dewu-sourcing`），member 角色自带，不存在另一个单独的得物入口。
3. `node scan-tenants.mjs --since=<网关启动时间 ISO UTC>`：逐个租户（23 个真实租户 + `_template`）读 `profiles\web\cordis.patch.yml` 和 `.credentials.yaml`，按不变量判断：`agent-default-model.provider` 是 `deepseek-official`、反推工具 `baseUrl` 是 dashscope 且 `apiKeyEnv` 指向 `runtime.env` 里真实存在的变量名、全文无 `ark` / `volces`、`connection` 行若存在则注入 `webStartup` 而不是 `webRuntime`、`.credentials.yaml` 无过期的 Ark 引用；并检查最近一次启动之后的日志。`--since` 之后启动过的租户有错误行才算 FAIL，更早的只算 WARN。`firstChunkTimeoutMs` 只报告值不判错；`llm-deepseek: config: models: []` 在正常租户里也有，不是异常。
4. 主 Agent 先运行 `node smoke-func.mjs --only=deepseek,dashscope,product,classifier`；通过后再运行 `node smoke-func.mjs --only=image2 --paid`。见下节。**每次发布后两步都必跑**，用户 2026-10-20 已同意生图加入固定流程（约一张最小图的费用）。
5. `node scan-product-jobs.mjs --hours=24 --release=<网关启动时间>`：商品套图任务失败率，发布前后各一组；观察用，只汇报数字，不单独触发回滚。发布后至少 3 个任务且失败率比之前高 30 个百分点以上才报 WARN（经验阈值，可调）。需要中文失败原因时由主 Agent加 `--out=<文件>`，scp 回来看。
6. `node scan-classifier.mjs --days=3`：真实任务里整品识别的 `classified / unknown / badJson` 计数，**`badJson` > 0 就要汇报**。

网关启动时间取 9090 监听进程的 `StartTime`（服务机本地时间，换算成 UTC 再传给 `--since`/`--release`）。

**子代理范围和验收**：按当前会话的分流规则选模型；统计任务优先 Luna high Fast，无法使用时由主 Agent 执行，不擅自换更昂贵的模型。允许两个统计子代理连接服务机，但每个仅运行分配的第 5 或第 6 项只读统计脚本；第 5 项子代理省略 `--out`，不得写服务机文件。它们不读凭据或 `runtime.env`、不调用模型、不修改服务机，也不决定发布或回滚。每个返回完整统计数字、警告、可见的读取错误和退出状态；主 Agent核对原始输出，第 5 项的 schema/读取失败也使第 6 项的统计不能视为完整。`scan-classifier.mjs` 会静默跳过读不到的文件，第 5 项检查也不能保证发现所有访问失败；统计只说明实际读取到的记录。需要保留中文失败原因时，主 Agent另行运行第 5 项并指定独立 `--out` 文件。

发布准备中的变更梳理、探针审查和回滚风险查证可并行委派只读代码调研；按当前会话的分流规则选择模型，主 Agent核对关键证据。子代理不得递归委派。

商品套图真实出图（主图+SKU、详情图）**不在每次发布的固定流程里**：花钱、占 GPU、产物落在待审目录，只在用户点名要跑时做。

**汇报格式**：先一句话「通过 / 哪几项不对」，再列失败项和原因。FAIL 时不要自己回滚，把回滚方式（`switch-repo-root.ps1 -To <上一个 release>`，再由用户重启）告诉用户。

## 功能探针 `smoke-func.mjs`

用法：`node C:\Users\AILAB\dsh-tmp\smoke-func.mjs [--only=deepseek,dashscope,image2,product,classifier] [--paid] [--image-model=<id>] [--n=6]`，末行 `RESULT: PASS|FAIL (n)`。

- **聊天（deepseek）**：`GET https://api.deepseek.com/models`（免费）+ 一次 8 token 聊天，并检查租户默认模型 `deepseek-flash` 仍在模型列表里（不在就 WARN）。`smoke` 账号没有 DeepSeek key，不能走页面聊天，所以直接打上游。
- **图片反推、视频反推（dashscope）**：`baseUrl` / `model` / `apiKeyEnv` 从 `_template` 租户补丁里读，不写死；文字请求 + 32×32 PNG 图片请求各一次。视频的 `video_url` 载荷没有被探测（和图片共用端点、模型、key）。
- **生成图片（image2）**：免费检查只能证明上游可达，**证明不了 key**（真 key 和假 key 查不存在的任务 id 都得到同样的 404），所以会报 WARN；要验证 key 必须加 `--paid`，用 `replyType: async` 提交一张最小图再轮询（默认模型 `gpt-image-2.5`，与代码里的 `DEFAULT_MODEL` 一致），按次计费。线上 `MONO_IMAGE_BASE_URL` 是**完整的生成接口地址**，代码用 `new URL('/v1/api/generate', base)` 拼接，绝对路径会替换 base 里原有的路径；探针里必须用同样的规则，直接字符串相加会拼出 `…/generate/v1/api/generate` 而 404，被误判成上游故障。
- **商品套图依赖（product）**：ComfyUI `/system_stats` 可达并报显存、`/queue` 报 GPU 是否繁忙、Toolbox 抠图网关有应答（根路径返回 404 是正常的）。只证明依赖在线，不证明套图能出图。`PRODUCT_SOURCE_ROOT`（`\\192.168.1.99\picture`）和 `PRODUCT_DETAIL_ROOT`（`P:\团队空间\…\【Agent生成导出-待审】`）是网络盘，SSH 会话看不到，只有租户后端能访问，所以不在此检查。
- **整品识别（classifier）**：见下节。
- **1688 筛款（得物）**：不探测，用户说现在没人用；入口存在性仍由 `smoke-page` 检查。

2026-10-20 发布后的参考值：聊天 0.6 s，反推文字 6.7 s / 图片 8.9 s，生图下单后 27–70 s 出图，ComfyUI（RTX 2080 Ti，空闲显存约 19.9 GiB）、Toolbox 在线。

## 整品识别（classifier）

商品套图每张原图先用 `deepseek-flash` 判断「完整商品 / 局部特写」，有两处调用：`packages/media/product-pipeline/src/cloud-main-source.ts` 的 `classifyCloudMainSource`（主图；答复无效时丢掉这张原图）和 `detail-order.ts` 的 `orderHatDetails`（详情图第 10 页；第一次无效答复就让整页失败，进而整套详情失败）。

- **2026-10-20 的问题**：请求 `max_tokens` 取 `sourceVisionMaxTokens`（256），而 `deepseek-flash` 默认开思考，思考内容和正文共用这 256 个 token；思考写不完就 `finish_reason=length`、正文为空，`JSON.parse('')` 报 `Unexpected end of JSON input`。真图复现（`classifier-real.mjs`）：线上写法 5/10 空答复，`max_tokens` 提到 1024 仍 1/10，加 `thinking:{type:'disabled'}` 10/10 正常且更快。
- **修复（已发布）**：两处共用 `classifier-completion.ts` 的 `requestClassifierCompletion`；配置项 `angleVisionDisableThinking`（默认 false，线上在网关 overlay `bundle\product-pipeline.cordis.yml` 里设为 `true`）开启时请求带 `thinking:{type:'disabled'}`；长度截断的空答复重试一次。**线上依赖 overlay 里那一行，新建网关策略目录时必须带过去**，否则回到旧行为。
- **探针局限**：`smoke-func --only=classifier` 用合成小图、默认请求（不带 `thinking:disabled`）发 `--n` 次，报告空答复/坏 JSON 次数；合成小图 8/8 正常，所以它**抓不到真图才触发的长思考，也不能证明修复生效**。修复是否生效看 `scan-classifier.mjs` 发布后的真实任务，或用户点名跑一次真实出图。
- 判断详情图任务为什么失败，**先读任务行的 `result` 字段再下结论**（`settled.error` 只有通用文案 `本次没有新增可交付图片…`）。`failedSources` 里的数字是页号（模特页 01/03/04/05，版式页 10/11，固定页 09）。页 05 的 `图片生成任务超时` 是上游厂商侧问题。

## 租户日志：只看「最近一次启动」

`tenants\<t>\gateway-backend.log` 是跨多次启动一直追加的历史文件，每次启动以一行 `=== <ISO时间> spawn on port N ===` 开头；空闲 30 分钟被网关停掉会写 `=== stopped by gateway: idle … ===`。`dsh web: http://…` 横幅每次启动出现两行，**不能**用来划分启动边界。

- 判断「是不是这次发布的问题」，只看最后一个 `spawn on port` 标记之后的内容。2026-10-20 旧版 `release-check` 对整个文件搜错误，把几小时前旧 runtime 下的 `feedback-ledger … ERR_MODULE_NOT_FOUND` 当成这次重启的错误，误报了一次 FAIL。
- `latest-spawn.mjs [--since=<ISO>]`：逐租户报最近一次启动是否干净，也列出 `did not activate` 警告。
- 日志文件被租户后端占用，读它要用共享读取（`[IO.File]::Open(path,'Open','Read','ReadWrite')`），`ReadAllText` 会抛 IOException。检查脚本里读取失败必须算 FAIL，不能被吞掉变成静默 PASS。

## 商品套图真实出图（只在用户点名时做）

触发只有 Agent 工具 `product_set`（→ RPC `productPipeline.start`），没有 HTTP 路由；页面上的按钮只是把 `请制作商品套图：<路径>\n生成范围：…（range=…）` 填进聊天输入框，要发出去、由 Agent 自己调用工具。需要一个有 LLM key 的租户（`smoke` 没有）；2026-10-20 用管理员租户 `jalen`。

- **样本**：`型麦-得物-品牌/【原图】-待制作/测试111棒球帽`（`Z:` = `\\192.168.1.99\picture`）。**绝不能拿真实商品的 `relativePath` 去测**，发布会覆盖该商品已有的主图/SKU/详情。
- **范围**：`main|sku|main-sku|images|all`。主图是付费云端生成（`gpt-image-2-vip`、2K medium，并发 2），每张原图 1 次；`onlyMain: ['<不带扩展名的文件名>']` 可限定 1 张。SKU 在本地 GPU 合成，不计费，不能限定张数。详情图第一次**只能整套出**（没有已发布的详情时 `onlySlots` 会抛 `no matching published template`），整套不完整就一张都不发布；模板 `hat-closeup-ulzzang-v2`（界面叫「年轻人群25-40」）有 4 页付费模特页（01/03/04/05）+ 页 10 平铺、页 11 细节（本地合成）。
- **痕迹**：每次带详情页的真实运行让该租户该模板的 `product_template_usage` 计数 +1（失败、取消也算，手动重试再 +1）；输出落在待审目录 `P:\团队空间\包罗\【Agent生成导出-待审】\<商品>-AI`（含隐藏的 `.dsh-images`），**Agent 不能删除，跑完要把路径告诉用户由用户删**；另外留下租户 `product_jobs.json` 里一行任务、一个聊天会话和若干 DeepSeek token。
- **拆成两次发送是有意的**：先 `main:` 再 `images`。这样模型若漏掉 `onlyMain`，只会多做主图，不会连带整套详情。
- 工具（`scripts/real-run/`，都由 `pset-run.ps1` 携带一次性登录链接启动；它需要 `DSH_GATEWAY_DATA`，否则链接会写进 release 目录，用法见脚本头注释）：`pset-explore.mjs` 只读，打开面板截图并导出控件标签；`pset-send.mjs <link> <out> main:<原图名>[:dry]|images[:dry]` 走真实界面选中样本并填入草稿；`pset-watch.mjs <sinceEpochMs> <maxMin>` 轮询任务状态（`partial-success` 它也报 PASS，要自己看 branches 里有没有 `failed`）；`pset-inspect.mjs <since> [--out=file]` 打印任务行；`scan-templates.mjs [--days=30]` 统计同事真正在用的模板。
- **真实发送被分类器拦过两次**，用户的选择是**自己在终端执行命令**；以后同样处理。`pset-run.ps1` 和脚本写入服务机都会被防护钩子拦，先让用户放行。

**致命坑：绝不能往聊天输入框里打换行，回车就是发送。** 2026-10-20 演练时 `keyboard.type('\n…')` 真的把任务发了出去，且丢掉了 `onlyMain` 限制，原本 1 张主图的演练变成 7 次付费生图。`main:` 模式的追加文字必须与草稿同一行、用空格连接。`:dry` 演练做完所有步骤和草稿核对但绝不点发送；真正发送前必须先演练一次，演练后用 `pset-watch.mjs` 确认没有新任务行。

界面写法（脚本里都踩过）：左侧是品牌目录树，要逐级点开 `型麦-得物-品牌` → `【原图】-待制作`，筛选框只搜当前这一层；范围单选里是全角加号 `主图＋SKU`；详情模板列表会先显示「正在加载模板…」，要等出现单选项再读；模板单选项没有 aria-label，按名字取。判断一次真实运行是否健康，要同时看任务终态、`branches[].failedSources`、待审目录里文件的修改时间，三者缺一不可。

## 已知坑

- `smoke-page.ps1` 必须带数据根环境变量（脚本里已设置），否则 CLI 会把 `users.yaml`、`login-links.json` 写进网关 release 目录；脚本带保险：发现这两个文件就拒绝继续。
- 登录链接落在 `/__gw/link` 页面，要点一次「以 smoke 的身份登录」按钮才算登录（脚本已处理）。
- 页面噪音可忽略：`manifest.webmanifest` 302、扩展 `runtime.lastError`、租户日志 `managed-workspaces audit rejected 1 record(s)`。
- 租户后端直接访问会 401，不要绕过；人工验证只在 smoke 覆盖不到的地方请用户做。
- 新建的账号没有 DeepSeek key，不要用 smoke 做聊天来回的测试。
- 终端输出中文是 GBK 乱码，脚本输出已尽量 ASCII；中文原因写进文件再 scp 回来看。
- `cand-verify.mjs` 写入的来源记录里 `branch` 是写死的旧值，不要把它当成实际分支。
- 服务机上还留着上一次事故的一次性脚本（`post-restart.ps1`、`ark-probe.mjs`、`dsh-fairwhale-postrestart.ps1` 等），关键字写死、Ark 已退役，不是通用检查，别当成现成的核对手段。

## 已知盲区

1. `release-check` 第 3 项只看**当前正在运行**的租户后端，而租户是按需启动的（2026-10-20 实测 23 个真实租户同时只有 3 个在跑）；`scan-tenants` 补上了全租户的配置不变量，但没有跑过的租户不会有新日志。
2. `smoke-page` 只用 `smoke` 一个租户登录，抓不到别的租户自己的配置覆盖问题。
3. `smoke-func` 之外没有任何核对会发真实模型请求；真图上的行为差异（例如整品识别）只能靠 `scan-classifier` 或真实出图发现。

## 待建

- 发布前自动化 `git cherry -v` 报告（现在是手工一条命令，见 A.1）。
- 发布后 24 小时的租户日志持续错误率观察脚本（`scan-tenants --since` 只覆盖启动期错误）。
- 视频反推 `video_url` 载荷探针。

## 维护规则

- 每次发布后、每次新增或修改探针后，**当场**更新本文件：改状态、改脚本位置和用法、补新踩的坑。不要等用户提醒。
- 改脚本在本目录改，再按「脚本在哪里」同步到服务机；不要只改服务机上的副本。
- 入口清单以 `scripts/verify/smoke-expect.json` 为准，产品新增或改名入口时同步改。
- 发现本文和脚本实际行为对不上时，以脚本为准并立刻修正本文。
- 新文件里不要出现 `verify-concrete-terms` 禁用的那个词；来源记录文件在运行时的名字用拼接写法（见 `cand-verify.mjs`）。
