---
kind: upgrade-guide
description: "商品主图默认付费云端精修，后台任务要求持久准入。"
---
# 云端商品主图与持久任务

[English](guide.md) | 中文

## 变更

商品主图默认 `mainBackend: cloud`、`cloudMainModel: gpt-image-2.5`，SKU 保留本地 ComfyUI。因此仅主图请求也使用付费云端生图，并要求附件存储及已配置原图分类器。显式 `comfyui` 保留本地主图流程。仅主图／SKU 范围不再需要详情模板。

后台启动要求 jobs、storage-domain、Session 投影、已就绪的 workspace registry 及持久 Session 写入服务。任务保存厂商 ID、原图哈希、截止时间、交付事实及完成确认。厂商接单未知时，重试前要求人工核查。

权益计量使用独立 `entitlement_metering` v1 账本及幂等操作 ID。首次只读导入保留 `entitlement_usage` v1 不变；旧运行时看不到后续余额。持久提供者的 JobRegistry `read`、`kill`、`remove` 可以返回 Promise。

## 迁移

自定义 `Agent` 实现必须提供 `wakePending(): void`：仅唤醒已有 inbox 工作，在活跃维护任务或取消活动结束前延后，并抑制销毁时的唤醒。持久完成通知通过此方法唤醒后台崩溃后恢复的通知，不再次插入消息。

1. 在商品流水线 `cordis.yml` 行选择 `mainBackend: cloud`，配置生图厂商与分类器。需要本地主图时设置 `mainBackend: comfyui`。启用云端前确认账号型号权限与额度。
2. 挂载上述持久任务及 Session 服务，并保留其配置存储。自定义消费者须 await JobRegistry `read`、`kill`、`remove`。新计量开始后，未核对余额前不得回退。
3. 使用 `range: main`、`sku` 或 `main-sku` 时无需详情模板；`images` 或 `all` 使用适当模板。确认云端符合条件／待提交数量，并检查 800×800 成品的自然阴影与商品保真。
4. 在一个已接单测试任务期间重启后端，再查询原 ID。确认一次厂商提交、一次成功图片扣量和一次完成通知。保持未知提交可见，人工替代前核查原厂商结果。
