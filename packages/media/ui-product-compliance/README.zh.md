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

在输入框工具行打开“商品违禁检测”，入口标签显示“实验”。当前版本只开放“淘宝链接”：弹窗顶部先显示服务机共用淘宝浏览器的登录状态，未登录时点“扫码登录”，在弹窗里的淘宝登录页扫码，登录成功后才能开始检测。素材上传和共享盘的界面代码保留，暂不显示。

报告卡片用一句话说明结果：几处要改、几处需确认，或没检测成功的原因。右侧结果页按公司巡查表逐项显示：每个商品先给结论和已检查的部位，“要改”的问题带原图缩略图并框出位置、引用原文和改法；随后每行规则显示要改、需确认、没问题、需对照内部记录或没检查。店招和售后评价本版不查。商品没检测成功时直接显示原因和“重试”；淘宝中途要求验证时显示“扫码登录”，登录后自动继续。规则编号、模型和坐标数字只保留在 Excel 和审计记录里。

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
