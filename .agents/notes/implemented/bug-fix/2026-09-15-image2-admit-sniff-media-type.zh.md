# Agent Note: Image2 准入按字节嗅探媒体类型

Status: implemented

[English](2026-09-15-image2-admit-sniff-media-type.md) | 中文

## 问题

发送 Image2 任务（含围巾标准摆拍模板及其编译姿势 JPEG）时，Host 以 `IMAGE_TYPE_MISMATCH`（`Declared image type does not match its bytes.`）拒绝，Gateway 折成 `gateway/internal`，toast 只显示错误码。浏览器 `File.type` 常跟重命名后的扩展名走，而 Host 准入用声明类型对照解码后的字节。

## 决策

**序列化草稿图时按魔数嗅探。** `ConversationController.encodeImage` 优先用 PNG/JPEG/GIF/WebP 签名，只有嗅探不到时才回退到浏览器 MIME。[围巾姿势 JPEG](../feature/2026-09-15-image2-scarf-studio-fold-template.zh.md) 重编码为无元数据的 sRGB JPEG，准入不再依赖带 EXIF 的源文件。

**Image2 生成失败时展示 Host message。** `submitImage2` 在有 `error.message` 时优先展示它，类型不匹配可读，而不只是 `gateway/internal`。

**从历史回挂的图按 `ref.mediaType` 起名。** `attachImages` 不再对所有类型默认文件名 `image.png`。

## 替代方案

**继续信任 `File.type`，让运营改文件名。** 否决：电商平铺图经常扩展名不对。

**Host 在声明与字节不一致时自动纠正。** 本次不做：准入本就负责核对；把线上海声明改对，所有上传路径都诚实。

## 后果

- 字节是 JPEG、却标成 `image/png`（或反过来）时，Image2 与普通发图都能过准入。
- 带 Host message 的 Image2 生成失败会在 composer toast 里显示该文案。
- 历史「用作参考」草稿的文件名扩展名与存档媒体类型一致。

## 测试

`packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` 钉死 JPEG 字节 + `File.type: image/png` 时嗅探为 `image/jpeg`。`packages/client/ui-image2/tests/composer.client.spec.tsx` 钉死生成失败优先展示 `error.message` 而非 `error.code`。
