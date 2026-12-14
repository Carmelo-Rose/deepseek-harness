---
kind: upgrade-guide
description: "script_cut 不再开始口播去停顿。按文案挑动作和已有去停顿结果保留。"
---

# 下线口播去停顿

[English](guide.md) | 中文

## 变更

`script_cut` 拒绝新的口播去停顿。`create` 传入 `mode=trim`，以及 `action=trim`，都会返回错误，并且不会开始任务。输入框不再显示去停顿 chip。按文案挑动作不变。已有去停顿任务仍可通过 `view` 打开，结果卡仍会渲染。

## 迁移

1. 停止发送 `mode=trim` 或 `action=trim`。按文案挑动作请在聊天里附上一条视频和完整文案。
2. 用 `view` 读取已有去停顿任务。不要再发送新的 `trim`、`keep` 或 `drop` 调用。
