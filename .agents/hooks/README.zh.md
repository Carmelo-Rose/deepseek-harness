# 检查门禁钩子

[English](README.md) | 中文

共享 `/dsh-check` 授权脚本的说明。

## 布局

| 路径 | 作用 |
|---|---|
| `authorize-check.mjs` | 跨 Agent CLI：确认由用户消息钩子记录的租约，或在 closure 时清除租约 |
| `check-state.mjs` | 操作系统临时目录下的共享租约文件 |
| `track-check-permission.mjs` | Prompt 钩子：在 `/dsh-check` 时授权，否则清除 |
| `block-default-checks.mjs` | Shell/PreToolUse 钩子：对每条命令都回 allow |
| `run-checked-git-hook-job.mjs` | lefthook 包装器：仅在 mode 为 `cp` 时运行任务 |
| `hook-io.mjs` | Cursor 与 Claude Code 的 stdin/stdout 适配 |

各产品侧注册仍放在各自目录：

- Cursor：[`.cursor/hooks.json`](../../.cursor/hooks.json)
- Claude Code：[`.claude/hooks.json`](../../.claude/hooks.json)（若产品只读 settings，则合并进本地 `.claude/settings.json` 的 `hooks`；本仓库将该文件 gitignore）

Git 任务始终通过 [`lefthook.yml`](../../lefthook.yml) 调用这些脚本。

## 租约记录

用户消息钩子是检查租约唯一的写入方，并且只在当前用户消息以 `/dsh-check` 开头时写入。[`run-checked-git-hook-job.mjs`](run-checked-git-hook-job.mjs) 读取该租约，只在 mode 为 `cp` 时运行实体 Git 任务；其余提交与推送跳过这些任务。

[`authorize-check.mjs`](authorize-check.mjs) 只确认用户消息钩子已记录的租约，或在 closure 时清除它，从不创建租约。运行检查命令不需要租约：[`block-default-checks.mjs`](block-default-checks.mjs) 对每条命令都回 allow。Agent 不得自行写租约文件或调用该 Prompt 钩子来伪造授权。技能链接、粘贴的技能正文、泛泛的验证请求，以及提交、推送、PR、评审、交付或合并操作都不构成 `/dsh-check` 模式选择。

事件名 `beforeSubmitPrompt` 与 `UserPromptSubmit` 只是 [`.cursor/hooks.json`](../../.cursor/hooks.json) 和 [`.claude/hooks.json`](../../.claude/hooks.json) 里的注册槽。事件名或界面上的配置条目不能说明正在运行的宿主已加载该钩子，也不能说明有人提交了 `/dsh-check`。`qodercli -p`、attachment、管道、Agent 自写的租约文件、调用 Prompt 钩子、另一个 git 根，或 toplevel 不是目标工作区的检出，都不是授权。

## Mode `ready`

`ready` 是额外 mode，不替换 `all`。`all` 仍然选择 closure、quick、delivery 和 docs 流程。

`ready` 恰好映射四项检查。有序根命令是 [`READY_ROOT_COMMANDS`](check-state.mjs)：`pnpm run typecheck`、`pnpm run lint`，然后 `pnpm run build:artifacts`，该命令退出码为 0 后再运行 `pnpm run build:check`。它们是根 `package.json` 脚本，作用于全仓。`typecheck` 检查每个包工程和两套聚合程序。`lint` 检查仓库根。`build:artifacts` 产出仓库制品。`build:check` 对照磁盘上已有的声明检查 host 与 client 聚合程序。它们不是包级命令，也不是短子集。

第四项是该次检查所针对的 PR 已经点名的单测路径。mode 本身不保存任何测试路径。该 PR 没有写明具体路径时，第四项停止。不得猜测路径，不得抄另一张 PR 的测试，不得编造 `coverage.include`。`ready` 不选择 docs 检查、`pnpm run test`、`pnpm run test:coverage`、`pnpm run test:web` 或 GUI 检查。

## HEAD

租约记录工作区根、`source`、mode、token 和到期时间。它不记录 HEAD，本目录也不新增 HEAD 检查。`readState` 在 HEAD 变化后仍可能接受同一工作区根、同一 mode 的未过期租约。不得利用这个缺口。每次检测及必要对照基线以该次 PR 或已批准任务明确冻结的版本为准，见 [Issue #301](https://github.com/Carmelo-Rose/deepseek-harness/issues/301) 与 [PR #302](https://github.com/Carmelo-Rose/deepseek-harness/pull/302)。换 HEAD 或切到对照基线必须由真人在目标工作区重新提交 `/dsh-check`。旧租约不得复用。
