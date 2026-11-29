---
kind: upgrade-guide
description: "罗盘算法单独发布推荐批次，买手试跑数据写入专用内部库。"
---

# 发布选品来源

[English](guide.md) | 中文

## 变更

推荐页读取已投递给当前租户的 Grok 核查报告和算法批次。其他来源标签的批次不能投递或展示给运营。原来已发布的 Grok 卡片保留原地址和完整报告行。

## 迁移

1. 导入正式 Grok 核查表时使用默认来源 `grok`。以前用自定义来源标签导入的表，先核实内容，再决定是否作为正式核查报告发布。
2. 收到榜单报告已发布的标记后，运行 `pnpm luopan:import-picks --algorithm --date YYYY-MM-DD --category <品类> --copy <只读副本>`。正式选品库和网关投递参数见[发布说明](../../../../packages/experimental/luopan-report/README.zh.md)。
3. 用[内部导入脚本](../../../../packages/experimental/luopan-report/scripts/sync_buyer_trials.py)将真实买手交件存入专用 SQLite 文件。用测试租户和虚构商品确认重新打开应用后仍可查看正式卡片和本租户的待测商品。
