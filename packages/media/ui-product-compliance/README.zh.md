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

在输入框工具行打开“商品违禁检测”，入口标签显示“实验”。当前版本只开放“淘宝链接”。每行粘贴一个链接，点“填入对话”生成可编辑请求，再从输入框发送后开始检测。入口保持选中，直到点击退出按钮。共用淘宝浏览器未登录时点“扫码登录”，在弹窗里的淘宝登录页扫码；登录完成前不能填入对话。登录后的账号信息不显示。素材上传和共享盘的界面代码保留，暂不显示。

一行简短工具记录说明已提交检测。可折叠的报告卡片显示整批进度或要改、需确认数，并列出每个商品的结论。卡片默认展开，先显示五个商品，其余可继续展开。点击商品会打开右侧结果页并定位到该商品；提交检测不会打开侧栏。结果页改为三栏工作台：顶部可按相互重叠的商品状态筛选，左侧按风险排序商品，中间只显示当前商品的分组检查表，右侧常驻显示标框原图、引用文字、来源位置和修改建议。“未检查”还包括未完成商品及缺失或部分取得的素材；内部价格和审批记录不混入自动确认项，没问题的行合并为一条可展开摘要，店招和售后评价仍不检查。商品没检测成功时直接显示原因和“重试”；淘宝中途要求验证时显示“扫码登录”，登录后自动继续。规则编号、模型和坐标数字只保留在 Excel 和审计记录里。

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
- [检查表报告决策](../../../.agents/notes/implemented/feature/2026-10-22-product-inspection-checklist-report.zh.md) — 报告为何是固定检查表，且只能靠记录判定的行永远不显示「没问题」。
- [检测工具](../tool-product-compliance/README.zh.md) — 对话检测与已有报告查询。
- [客户端资源](../../client/resources/README.zh.md) — 共享资源生命周期。
- [文件上传](../../client/file-upload/README.zh.md) — Session 专属暂存文件。

<a id="model-experience"></a>
## 模型体验

### 检测请求与报告追问

#### 模型看到的内容

发送后的检测草稿是一条普通用户消息，以 `请检测以下商品是否违规：` 开头，每行包含一个商品链接。模型通过 `product_compliance_check` 启动批次。发送后的追问包含 `reportId` 和可选 `productId`，要求模型通过 `product_compliance_report` 读取已有结果。填入草稿、查看结果和操作临时登录页面不会向模型提供输入。

#### Token 影响

已发送请求或追问产生普通用户消息的开销。打开、筛选和预览已有报告内容不会启动模型回合。

#### KV 缓存影响

已发送请求或追问追加在可复用请求前缀后。浏览器交互不会改变模型历史。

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
