# 展示 Grsai 模型维护状态

[English](grsai-model-status.md) | 中文

内置 Web 和 Desktop profile 在配置 `MONO_IMAGE_BASE_URL` 后自动监控 Grsai 维护状态。已有的 `MONO_IMAGE_BASE_URL` 必须指向实际配置的生成接口；监控的匿名目录检查不需要 API Key，也不生成付费图片。

在仓库中启动内置 Web profile：

```sh
pnpm dsh web --no-open
```

监控在启动时立即同步，并在 `Asia/Shanghai`（UTC+8）每天 09:00、13:00、16:00 同步。Host 需持续运行才能按时检查。在 Image2 中打开模型选择器：维护状态与模型名同一行显示为「🔧 维护中」；正常模型只显示名称。已公告维护的线路不能被选择或用于新的生成请求；已提交任务仍可恢复结果。

检查失败或结果超过 24 小时时，页面显示状态未知，并允许生成。检查失败后每分钟重试一次，最多五次。模型没有维护公告不代表生成已经验证成功。调整当地检查时间、时区、请求时限、结果有效期或重试次数时，参阅[监控配置与限制](../../packages/media/grsai-model-status/README.zh.md)。
