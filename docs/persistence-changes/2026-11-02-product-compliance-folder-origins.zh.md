---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-02-product-compliance-folder-origins

[English](2026-11-02-product-compliance-folder-origins.md) | 中文

## 概述

在直接检测的用户消息来源中记录浏览器原始文件夹归属。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-02-product-compliance-folder-origins
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-23-prompt-tool-features"
    after: "6b4e174849cac433590ede6fe0b913411ce03c966a19a4f4e609f9a459cdeb1a"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-23-prompt-tool-features"
    after: "bfaca82e766b61d33c85cfe6e943d5d7a73b7c36a16401fcd64fc35702af23f2"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-23-prompt-tool-features"
    after: "0ea5d2fd31eeb7ed30e679a2272eb2450be047a2000a52139dbec26c01f5aac8"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-23-prompt-tool-features"
    after: "a98e786fc9950e34bdadf55665734e4feb551264be807ba14a280e56310d9ba2"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增来源分支保留 kind=user 和 toolFeature=product-compliance。已有读取器接受既有用户来源与未改变的模型内容，并忽略文件夹来源信息；新读取器在来源缺失、损坏或与附件不对应时保留普通附件展示。既有事件判别字段及必填字段均不改变，所有含消息来源的根类型保持同版本可读。

<a id="verification"></a>
## 验证

Host 请求和服务测试通过，覆盖原始字节数、相同内容寻址图片在多个位置出现、不启动普通模型回合，以及持久化重开。Chat 来源与附件展示测试、UI 文件夹来源解析测试通过。

<a id="dev-note"></a>
## 开发备注

无。
