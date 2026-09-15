# 检查门禁钩子

[English](README.md) | 中文

共享 `/dsh-check` 授权脚本的说明。

## 布局

| 路径 | 作用 |
|---|---|
| `authorize-check.mjs` | 跨 Agent CLI：写入或清除工作区检查租约 |
| `check-state.mjs` | 操作系统临时目录下的共享租约文件 |
| `track-check-permission.mjs` | Prompt 钩子：在 `/dsh-check` 时授权，否则清除 |
| `block-default-checks.mjs` | Shell/PreToolUse 钩子：无租约时拒绝检查命令 |
| `run-checked-git-hook-job.mjs` | lefthook 包装器：仅在 mode 为 `cp` 时运行任务 |
| `hook-io.mjs` | Cursor 与 Claude Code 的 stdin/stdout 适配 |

各产品侧注册仍放在各自目录：

- Cursor：[`.cursor/hooks.json`](../../.cursor/hooks.json)
- Claude Code：[`.claude/hooks.json`](../../.claude/hooks.json)（若产品只读 settings，则合并进本地 `.claude/settings.json` 的 `hooks`；本仓库将该文件 gitignore）

Git 任务始终通过 [`lefthook.yml`](../../lefthook.yml) 调用这些脚本。

## 跨 Agent 路径

每次 `/dsh-check` 运行都以：

```sh
node .agents/hooks/authorize-check.mjs <mode>
```

开头。Prompt 钩子仍是便利手段。授权不得依赖它们，这样没有 Cursor/Claude 钩子接线的 Agent 仍能为 `cp` 解锁 lefthook，并在存在对应钩子时满足 shell 拦截。
