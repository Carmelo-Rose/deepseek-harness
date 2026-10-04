---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-04-hat-reference-preview

[English](2026-10-04-hat-reference-preview.md) | 中文

## 概述

帽子参考预览为 video/generation 检查点增加可选 remake 元数据，保存进度、原视频起点、素材分析、参考帧编辑提示词、原声状态和待审片的口型状态。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-04-hat-reference-preview
baseline: false
changes:
  - root: "event:video/generation"
    previous: "2026-10-03-video-generation"
    after: "c682affd5b031fafd2ff9526109a32edc9d2cd3e12b7f9d58bb41ea2124e9998"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

原事件名和必填字段不变。旧检查点省略 remake，继续按普通视频处理。新读取器接受两种形式；新增可选字段不需要改变 Session 写入格式。未完成任务恢复时保留可选模板信息，不重新提交付费任务。

<a id="verification"></a>
## 验证

直接视频和分析模块的聚焦测试通过，包类型编译通过，人工编写的 hat-reference-remake Session 已通过 dsh --profile headless 回放。模板输入及结果文件选择有前端聚焦测试；本地媒体和 Web 组合检查分别覆盖工作流。

<a id="dev-note"></a>
## 开发备注

无。
