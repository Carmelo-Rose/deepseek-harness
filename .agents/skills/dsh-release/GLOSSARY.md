# 发版名词白话表

先用一个比喻把整件事串起来：线上 :9090 像一家**商场**。

- **runtime** 是商场里的全部**店铺和设备**（程序本体）。
- **网关**是**前台接待**：谁来了，就给谁开一间独立的店面（租户后台）。
- **Console** 是**物业管理室**：能让前台下班、上班。
- **release 目录**是每次装修好的**整套新店面方案**，旧方案留着，随时能换回去。
- **repoRoot** 是前台墙上的**门牌指引**：「今天带客人去哪一套方案」。
- 发版 = 在后面把新方案装好、检查好，然后**把门牌指引改过去，让前台重新上班**。

下面每条先说人话，再给具体位置。

| 名词 | 大白话 | 具体是什么 |
|---|---|---|
| runtime | 程序本体，一整套装好依赖的应用 | `D:\hyk_sort\releases\baoluo-dsh-runtime-<日期>-dev<提交>-<后缀>`，每次发布新建一个，旧的不删 |
| 网关（gateway） | 前台。用户进来先到它，它按需给每个租户启动一个后台进程，空闲 30 分钟再收掉 | 监听 :9090/:9091；配置 `D:\hyk_sort\dsh-lan\config\gateway.config.yaml` |
| 租户（tenant） | 一个用户（或一组人）独享的工作空间，有自己的配置和数据 | `dsh-lan\tenants\<名字>\`，约 100 个，同时在跑的通常只有几个 |
| Console | 物业管理室，管网关的起停、角色与权限、模型控制 | Baoluo Console；项目文件里 `dsh-gateway` 的 `cwd` 决定网关从哪个目录启动 |
| ConsoleAgent | Console 派去盯网关的值班员：网关进程没了，它会自动重新拉起 | 配置 `restart: on-failure`；所以杀掉网关父进程后约 6 秒会自己回来 |
| `BC Model Control` | 一本小账本，记着「新用户默认用哪一版」；Console 的「发布到全部」读它 | 计划任务，端口 9092，配置 `config\model-control.env` 的 `DSH_MODEL_DEFAULT_RELEASE`；改了值要用 `restart-model-control.ps1` 重启它才生效 |
| `repoRoot` | 门牌指引：租户后台该用哪一套 runtime | `gateway.config.yaml` 里的 `harness.repoRoot`；用 `scripts/release/switch-repo-root.ps1` 改 |
| 封印（seal） | 出厂防拆贴纸。发布时给配置文件算一份指纹，网关启动时核对，对不上就拒绝启动 | `<runtime>\management\release.json`；`seal-cand.mjs` / `seal-run.ps1` 生成，`verify-management.mjs` 校验。封印之后不能再改这个目录 |
| 网关策略目录 | 「谁能用什么功能」的规则集 | 看运行中 `tenant-runner` 命令行的 `--patch <目录>\tenant.cordis.patch.yml`；现在是 `apps\baoluo-console\gateway` |
| overlay / 补丁 | 在默认配置上再盖一层「线上专用」的设置，像给默认值贴便利贴 | `*.cordis.patch.yml`、`bundle\product-pipeline.cordis.yml`；改它要在封印之前，并先备份 |
| 分配表（registry） | 一本名册，给每个租户单独指定跑哪个版本。**2026-11-06 起已退役**，现在只靠 `repoRoot` | `state/tenant-deployments.json`；回来了就要走 `examples/prepare-registry`、`switch-registry` 配方 |
| 灰度（canary） | 只让一小部分租户先用新版本 | 分配表里带 `sourceCli` 的记录；现在随分配表一起退役 |
| 候选（cand） | 还没上线的新版本，在服务机上先装好、先验证 | `D:\hyk_sort\apps\dsh-cand-<sha>`（构建目录）+ 新 release 目录 |
| `dsh-dev` / :3080 | 你的测试场，和线上完全分开 | `D:\hyk_sort\apps\dsh-dev`，端口 3080 |
| 热修（hotfix） | 只送几个修复提交，不带 main 上还没发过的东西 | 见 SKILL.md「热修发布」 |
| 探针（probe） | 发完版自动做的「体检」：假装一个用户点一遍关键功能，或打一下上游接口看通不通 | `scripts/verify/` 下的脚本；`smoke-page` 点页面，`smoke-func` 打上游，`scan-*` 扫日志和配置 |
| `PASS` / `FAIL` / `WARN` | 体检结果：通过 / 不对，必须停 / 有疑点但不拦 | 脚本末行 `RESULT: …` |
| 防护钩子 + 放行 | 保险丝与合闸：钩子默认拦截所有碰线上的命令，你在笔记本终端执行一条放行命令，30 分钟内才放行 | 钩子和放行文件都在**笔记本**的 `~/.claude/`，不在服务机；Agent 不能自己合闸 |
| 更新日志 `OK` / `CHANGED` / `MISSING` / `PENDING` / `RETROACTIVE` | `check-release-notes.mjs` 的结果：`OK` 线上已有且没动；`CHANGED` 改了已发布的条目（拦）；`MISSING` 已发布的条目被删了（拦）；`PENDING` 新条目，还没发布（可以改）；`RETROACTIVE` 新条目的日期不比线上最新晚（拦） | 更新日志是打进客户端 bundle 的，发布后再补就得再发一次 |
| 延后台账 | 临时发版没写更新日志，先把「用户能感知的变化」记在小本子上，下次一起写 | `release-notes-backlog.md` |
