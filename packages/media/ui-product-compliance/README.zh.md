---
description: "从对话检查商品素材批次、查看已保存证据，并完成私有淘宝登录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-compliance

[English](README.md) | 中文

## 概述

从对话检查商品链接、粘贴文案、截图、文件夹、ZIP 和已配置的公司共享盘。提交素材批次前可预览商品分组并确认素材部位。打开已保存报告后，可筛选结果、查看原始证据、下载 Excel，或预填追问而不重新检测。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在公司 Web 配置中，将本 UI 与[检测内核](../product-compliance/README.zh.md)、文件上传、资源、对话和右侧栏服务组合。本浏览器插件没有配置字段。

```yaml
- name: '@deepseek-ai/dsh-ui-product-compliance'
```

在输入框工具行打开“商品违禁检测”。素材表单接受单个文件、整个文件夹、ZIP、粘贴截图和纯文案。同名文件通过目录路径区分。文件夹无法读取时保留原有选择。可选择整体一个商品或每个一级子文件夹一个商品；预览商品、确认部位并勾选分组确认后开始检测。

暂时无法连接的共享盘置灰；“刷新”会重新探测。目录浏览只读，所选文件夹仅作为检测来源，不创建工作区。历史报告只列出当前对话的报告。

配置错误会指出缺少的检测服务，并保留批次供重试。用户提示不展示 Host 诊断内容。

报告卡片打开右侧栏中的已保存报告。商品、状态和规则筛选只读取已有结果。原图通过共享预览打开；每条结果旁保留原文字位置和图片坐标。追问按钮只在空输入框预填报告信息，不覆盖草稿、附件或已启用的工具。

商品检查完成且没有发现问题或疑似风险时，显示“已检内容未发现问题”。待核验与未检测项仍保留明细，并在判断旁分别计数；该判断不代表整体通过。筛选不会改变商品判断或这两类数量。

等待淘宝验证的报告可打开临时服务机浏览器窗口。鼠标、拖动、滚轮、按键和粘贴文字只操作当前租约页面。“已完成验证”会先释放浏览器控制，再继续采集。关闭窗口停止发送新输入并释放租约；截图和输入内容不作为素材上传。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

生成的 Agent 作用域 Remote 提供所有 Host 操作。UI 保留尚未提交的表单状态，报告和图片读取使用共享资源模型。同一发布标识将生命周期更新折叠为一张对话卡。图片对象 URL 随预览关闭释放，登录输入与报告数据具有独立的临时生命周期。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [检测内核](../product-compliance/README.zh.md) — 来源、规则和持久结果。
- [检测工具](../tool-product-compliance/README.zh.md) — 对话检测与已有报告查询。
- [客户端资源](../../client/resources/README.zh.md) — 共享资源生命周期。
- [文件上传](../../client/file-upload/README.zh.md) — Session 专属暂存文件。

<a id="model-experience"></a>
## 模型体验

### 报告追问

#### 模型看到的内容

只有用户发送的追问会进入普通对话。追问包含 `reportId` 和可选 `productId`，并要求模型通过 `product_compliance_report` 读取已有结果；查看结果和操作临时登录页面不会向模型提供输入。检测调用属于内核及其工具消费者。

#### Token 影响

已发送追问产生普通用户消息的开销。打开、筛选和预览已有报告内容不会启动模型回合。

#### KV 缓存影响

已发送追问追加在可复用请求前缀后。浏览器交互不会改变模型历史。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

以下限制属于浏览器 UI。

- **未提交表单保存在本页** — 输入框入口保持挂载时，关闭弹窗仍保留选择；刷新页面会清空。已提交报告保存在 Host。
- **共享盘状态取决于 Host** — 仅浏览器电脑恢复网络，不会替 Host 进程挂载缺失的盘符。“刷新”显示当前 Host 探测结果。
- **浏览器交互需要有效租约** — 登录窗口不可用或租约过期时需重新打开；释放失败不会继续采集。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
