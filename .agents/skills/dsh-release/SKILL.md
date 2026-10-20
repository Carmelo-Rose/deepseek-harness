---
name: dsh-release
description: 把 DeepSeek_Harness 的某个提交发布到 AILAB 服务机的正式环境（:9090，Baoluo release 目录），并在用户重启网关后自动核对。当用户说"发布正式环境/发布到服务机/上线/切正式/核对线上/验收线上/发完帮我检查"时使用。包含构建、封印、切换 repoRoot、重启后的服务器侧核对和页面核对。
---

# DSH 正式环境发布与核对

线上 :9090 不是 `deepseek-harness` 目录，而是 `D:\hyk_sort\releases\` 下的 Baoluo release 目录。
`promote-prod.ps1` 已废弃，不要用。连接方式见 `ailab-server` skill。**只用 PowerShell 工具做 ssh/scp**；复杂命令一律「写 .ps1 → scp 上去 → ssh 执行」，不要嵌套引号，不要 `| more`（会卡死）。

## 硬规则

1. 没有用户明确的正式命令，不碰 :9090、`D:\hyk_sort\releases\`、`D:\hyk_sort\dsh-lan`。
2. 防护钩子会拦截。被拦就让用户在**笔记本**终端执行放行命令（30 分钟有效），不要自己创建或绕过放行文件。
3. **重启网关只能用户在 Baoluo Console 里点。** 我没有也不该用管理员登录态。
4. 只读核对不需要放行，可以随时跑。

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

封印前核对候选网关包含上述覆盖、既有共享及角色策略得到保留、正式启动环境包含该凭据引用。安装后的商品套图目录必须包含 `hat-fairwhale-v1`（正式）与 `scarf-fairwhale-experimental-v1`（Beta），并通过模板清单与资源校验。网关策略有改动时创建新的网关目录，与候选 runtime 一起封印，再切换 Console 的 `cwd` 和 `harness.repoRoot`。

重启后用 `smoke` 成员账号核对帽子位于正式区、围巾位于 Beta 区、两者预览能加载，以及“提需求”入口和表单可用。检查入口不提交真实 GitHub Issue，也不触发付费出图；完整生成或真实提交需要对应的明确任务授权。

## A. 发布（只在用户下了发布命令后做）

1. 确认要发的提交（默认当前分支 HEAD）。服务机没有 GitHub 凭据，代码要 bundle + scp 到服务机 `D:\hyk_sort\apps\dsh-dev`（脚本 `dev-apply.ps1`、`dev-head.ps1`）。先看 `dsh-dev` 的 HEAD 和 `D:\hyk_sort\releases\` 里是否已经有这个提交的候选目录（名字形如 `baoluo-dsh-runtime-<日期>-dev<sha>`），有且装好就复用，不要重建。
2. 构建 → 安装 → 校验（都在 `C:\Users\AILAB\dsh-tmp\`）：`cand-build.ps1 -Sha <sha> -Work D:\hyk_sort\apps\dsh-cand-<sha>`、`cand-install.ps1 -Work <同上> -Rel <新 release 目录> -LiveRel <线上 release 目录>`、`node cand-verify.mjs`。约 7–10 分钟，BelowNormal 优先级。安装如果被中断，必须 `rmdir /s /q node_modules` 后整装一次，并对比 tarball 条目与已装文件。
3. **封印（必做）**：先完成上面的正式配置核对。网关启动会校验 `<repoRoot>\management\release.json`，缺了或字节对不上就拒绝启动。
   在构建克隆目录里运行：`node --import tsx/esm C:\Users\AILAB\dsh-tmp\seal-cand.mjs <克隆目录> <候选 release 目录> <网关策略目录>`，
   或直接跑包装脚本 `seal-run.ps1`（里面的目录是写死的，换版本要改）。网关策略目录取自运行中 `tenant-runner` 的命令行；策略需要修改时使用核对过的新候选网关目录。
   封印后用 `node scripts\verify-management.mjs <rt> <gw> D:\hyk_sort\dsh-lan\config\gateway.config.yaml` 对线上配置再校验一次。封印后不要再改候选目录或网关策略文件。
4. 切换：`switch-repo-root.ps1 -To <候选 release 目录>`（自动备份配置，只改 `harness.repoRoot`）。**配置改完在重启前不生效，但网关意外退出会拉起新版，所以马上通知用户重启。**
5. 停下，告诉用户：在 Baoluo Console 重启 `dsh-gateway`（先停，确认 9090/9091 释放，再启动），并给出回滚方式（把 `repoRoot` 改回上一个 release，再重启）。

## B. 核对（用户说"已重启"之后，或随时只读检查）

两步都不需要放行钩子里的写操作。

1. 服务器侧：
   ```powershell
   ssh -i ~/.ssh/id_ed25519 -o StrictHostKeyChecking=no AILAB@192.168.1.198 "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\AILAB\dsh-tmp\release-check.ps1"
   ```
   检查：9090/9091 同一个进程在监听、封印校验通过、所有租户后端在配置的 release 上、前端 bundle 含 `ModeChip`、近 20 分钟租户日志无模块/封印报错、HTTP 302/200。最后一行 `RESULT: PASS` 或 `FAIL (n)`。
2. 页面侧：
   ```powershell
   ssh -i ~/.ssh/id_ed25519 -o StrictHostKeyChecking=no AILAB@192.168.1.198 "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\AILAB\dsh-tmp\smoke-page.ps1"
   ```
   用专用账号 `smoke`（member 角色）的一次性登录链接，在服务机上用无头 Chrome（Playwright）登录，检查五个入口（生成图片、商品套图、1688 筛款、图片反推、视频反推）都在、没有未捕获异常、不是停在登录页。期望入口写在服务机的 `smoke-expect.json`；产品新增/改名入口时同步改这个文件。截图在 `C:\Users\AILAB\dsh-tmp\smoke-out\home.png`，需要时 scp 回来看。
   「得物」入口就是页面上的「1688 筛款」chip（功能 id `dewu-sourcing`），member 角色自带，已在断言里；不存在另一个单独的得物入口。

核对结果汇报：先一句话「通过 / 哪几项不对」，再列失败项和原因。FAIL 时不要自己回滚，把回滚方式告诉用户由用户决定。

## 已知坑

- `smoke-page.ps1` 必须带数据根环境变量（脚本里已设置），否则 CLI 会把 `users.yaml`、`login-links.json` 写进网关 release 目录；脚本带保险：发现这两个文件就拒绝继续。
- 登录链接落在 `/__gw/link` 页面，要点一次「以 smoke 的身份登录」按钮才算登录（脚本已处理）。
- 页面噪音可忽略：`manifest.webmanifest` 302、扩展 `runtime.lastError`、租户日志 `managed-workspaces audit rejected 1 record(s)`。
- 租户后端直接访问会 401，不要绕过；人工验证只在 smoke 覆盖不到的地方请用户做。
- 新建的账号没有 DeepSeek key，不要用 smoke 做聊天来回的测试。
- 终端输出中文是 GBK 乱码，脚本输出已尽量 ASCII。
