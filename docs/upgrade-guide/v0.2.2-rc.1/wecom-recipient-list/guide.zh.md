---
kind: upgrade-guide
description: "商品违禁检测在 wecomRecipients 为空时不再补入企业微信接收人。"
---

# 企业微信转发不再补入接收人

[English](guide.md) | 中文

## 变更

`wecomRecipients` 里没有「何盈快」时，`forwardOptions` 以前会补上这一行。其 UserID 来自 `PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI`，变量未设置时为空。现在空的 `wecomRecipients` 保持为空。已配置的行不变。企业微信测试模式的发送仍返回模拟结果，且不请求企业微信。测试模式这句话只出现在企业微信渠道。可见部门名单和工作台分享不变。

可选检测覆盖层仍有一行明确的 `wecomRecipients`。加载该覆盖层的 Host 保留这一行。名单为空且依赖自动补入的 Host 不再收到这一行。

## 迁移

1. 打开 Host 上 `@deepseek-ai/dsh-product-compliance` 的配置。若 `wecomRecipients` 已经包含凭据缺失时需要显示的每个人，保持不动。示例覆盖层里现有的那一行就是这份明确名单。
2. 若名单为空且仍需要该成员，把 `{ label, userId }` 写入 `wecomRecipients`。`userId` 填通讯录 UserID，不要把显示名当作 UserID。修改覆盖层或覆盖层所读变量后重启 Host。
3. 在未设置企业微信凭据时核对 `forwardOptions`：`wecom` 等于已配置的行，且 `wecomReady` 为 false。凭据已设置且测试模式关闭时，`wecom` 仍是可见部门，不是 `wecomRecipients`。
