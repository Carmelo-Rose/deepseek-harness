# 展示 Grsai 模型维护状态

[English](grsai-model-status.md) | 中文

当图片生成部署使用 Grsai，且租户需要在生成前看到供应商维护公告时，使用此可选 overlay。已有的 `MONO_IMAGE_BASE_URL` 必须指向实际配置的生成接口；监控的匿名目录检查不需要 API Key，也不生成付费图片。

在仓库中通过 overlay 启动内置 Web profile：

```sh
pnpm dsh web --patch apps/cli/config/examples/grsai-model-status/cordis.patch.yml --no-open
```

overlay 在启动时立即同步，并在 `Asia/Shanghai`（UTC+8）每天 09:00、13:00、16:00 同步。Host 需持续运行才能按时检查。在 Image2 中打开模型选择器：维护状态与模型名同一行显示为「🔧 维护中」；正常模型只显示名称。已公告维护的线路不能被选择或用于新的生成请求；已提交任务仍可恢复结果。

检查失败或结果超过 24 小时时，页面显示状态未知，并允许生成。模型没有维护公告不代表生成已经验证成功。调整当地检查时间、时区、请求时限或结果有效期时，参阅[监控配置与限制](../../packages/media/grsai-model-status/README.zh.md)。
