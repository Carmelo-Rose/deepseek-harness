# Agent Note: 提高本地附件图片准入默认上限

Status: implemented

[English](2026-09-17-attachment-admission-limit-raise.md) | 中文

## 问题

Image2（及其他附件消费方）上传商品图时，源图一旦超过出厂的单边或字节上限就会被拒（`IMAGE_DIMENSION_TOO_LARGE` / `IMAGE_TOO_LARGE`）。影棚与手机原图经常超过原先的 8192 px / 20 MiB 默认值，艺术家不得不在 Send 前先缩小，尽管准入之后本来就会为模型请求做规范化。

## 决策

只提高 `@deepseek-ai/dsh-attachment-local` 的源图准入默认值：

| 字段 | 原值 | 新值 |
|---|---|---|
| `maxImageBytes` | 20 MiB | 100 MiB |
| `maxMessageImageBytes` | 200 MiB | 500 MiB |
| `maxImagePixels` | 64,000,000 | 268,435,456 |
| `maxImageDimension` | 8192 | 16384 |

规范化预算（`normalizedImageMaxPixels` 2048×2048、`normalizedImageMaxDimension` 8192、`normalizedImageMaxBytes` 4 MiB）不变：更大的源图仍会为持久存储与后续模型/Image2 路由缩小。限制仍可由部署配置覆盖；Image2 不为这些上限单独写死天花板，也不因此强制模型——composer 发送当前选中的模型（透明底模板除外，该模板仍需 sunburst 才能出 alpha）。

`/api/file` 展示服务继续复用 `imageLimits.maxImageBytes`，其拒绝阈值随同一提高而变化。

## 考虑过的替代方案

**仅在部署的 cordis.yml 覆盖。** 对单机够用，但每条 Image2 艺术家路径都会撞上同一拒绝；产品默认值需要跟着一起移动。

**与准入一并提高规范化预算。** 暂不采纳：模型请求体与解码成本仍由现有规范化目标约束；只有厂商路径证明需要更大保留光栅时再放宽。

**浏览器上传前自动缩小。** 之后可作 UX；不能取代 Host 准入作为权威，静默客户端缩小还会让审片看不到过大原图。

## 后果

过大的影棚静物可直接附加，不必先手动缩小。峰值解码内存与上传耗时随新上限上升；需关注 Host OOM 与缓慢 Send。HTTP 载体默认 `maxRequestBodyBytes` 为 768 MiB，使默认 500 MiB 图片总量在 base64 膨胀后仍能装下；网关租户 overlay 若整段替换 Connection `config`，必须把 `trustedHosts` 与该上限一并重写。markdown-images e2e 的 oversized 夹具必须超过新的字节默认值。配置目录 JSDoc 与附件子系统文案跟踪新数字。
