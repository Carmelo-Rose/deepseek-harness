---
description: "Web 客户端的罗盘每日报告卡片、侧栏分页阅读与基于报告的追问。"
kind: package-reference
---

# @deepseek-ai/dsh-experimental-ui-luopan-report

[English](README.md) | 中文

把 `luopan/report-published` 事件渲染为持久的对话摘要卡，并在右侧栏打开完整报告。使用[对话](../../../docs/subsystems/conversation.zh.md)与侧栏扩展点；接收或打开报告不会启动模型回合。

<a id="summary"></a>
## 概述

罗盘每日报告的 Web 卡片与侧栏页面：固化异动与榜单快照、服务端分页、可重试读取，以及基于报告的追问。接收或打开不启动模型回合；问题带着 `reportId` 到达罗盘工具，Gateway 在登录过程中保留深链接。

## 目录

- [概述](#summary)
- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在 Web profile 中与 [luopan-report](../luopan-report/README.zh.md)、[tool-luopan](../tool-luopan/README.zh.md) 一起挂载。Gateway 租户覆盖配置包含三者。Host 报告插件用当前租户任务中已发布的报告授权每次数据读取。

摘要卡显示采集时间、异动与类目计数、失败、首次基线和积压标识。侧栏区分固化异动明细和榜单快照，并按视图提供轮次、类目、商品、异动类型、榜单及排序筛选。两种视图均使用服务端分页和商品虚拟列表，图片懒加载。读取失败可重试，改变筛选会取消未完成请求。

`/?session=luopan-main-YYYY-MM-DD&report=1` 形式的链接先校验报告访问权，再选择已有任务并打开对应侧栏页。Gateway 在登录、密码错误重试和切换账号时保留签名的站内目的地址。接收账号不匹配时只显示切换账号页，不显示报告数据。

<a id="model-experience"></a>
## 模型体验

### 报告到达

#### 模型看到的内容

`luopan/report-published` 事件渲染为持久的对话卡，展示线路、采集时间、异动与类目计数、失败、首次基线与积压标识；不产生任何模型消息。

#### Token 影响

渲染无 Token 影响；只有事件自身的日志历史存在。

#### KV 缓存影响

无；卡片属于任务历史，打开报告不产生请求流量。

### 报告追问

#### 模型看到的内容

**追问这份报告**把用户问题作为普通用户消息写入日志，其中包含所选报告编号与采集时间；提示词要求模型向罗盘工具传入 `reportId`，Host 工具执行器独立校验报告归属和允许的查询范围。

#### Token 影响

只有问题本身的普通用户消息历史以及随后的工具调用与结果。

#### KV 缓存影响

仅追加；后续工具读取不使既有缓存条目失效。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 采集库必须保留已发布报告引用的批次、异动与快照；报告不会把商品行复制到任务日志。
- 商品链接和图片来自采集器，浏览器需要能访问相应 HTTP(S) 地址。
- Gateway 的线路接收账号、Workspace、共享 token、数据库路径以及采集端投递开关仍由部署配置决定。

<a id="dev-note"></a>
### 开发备注

不发布运行时不变量伴随包：本包渲染日志事实和请求级查询结果，没有需要独立比对的 Host 状态。浏览器在渲染前校验报告响应字段，Host 数据接口和工具授权分别归对应包负责。
