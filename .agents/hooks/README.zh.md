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
