# Agent Note: image_to_prompt 不持久化厂商 data URL

Status: implemented

[English](2026-08-21-image-to-prompt-omit-data-url-meta.md) | 中文

## 问题

成功的 `image_to_prompt` 在读取用户会话附件时，会把该图编成 `data:` URL 发给视觉端点。插件随后把这段 URL 复制进 `output.presentationMeta`，并拼进 `presentResult` 的 view 内容。两份载荷都会走实时 `session/event` mux 帧，并写入持久化的 `tool/result` 事件。

一张常见截图会得到 0.5–1.8MiB 的 `data:` URL。实时帧大到 Web UI 的工具卡片一直停在 running：host 已经追加了 `tool/result` 和 `turn/end`，重开会话（HTTP 历史）能画出 OUT 文本，但页内 mux 路径从不把卡片收尾。没有 `data:` URL 的失败调用只有几百字节，可以实时收尾。提示词本身只有几百字；唯一无界的字段是图片字节。

这与[请求级图片载荷说明](2026-08-18-request-image-payload-bound.zh.md)里的提供方请求上限不是同一层：那条约束裁的是*对话框模型*请求里的图片。这里多出来的字节在*工具结果*事件及其实时 view 上。

## 决策

`packages/media/tool-image-to-prompt` 在调用使用会话附件时，仍把 `data:` URL 发给视觉端点（由 [Ark 默认配置说明](../feature/2026-08-21-image-to-prompt-ark-defaults.zh.md) 持有）。该 URL 仅用于本次请求。

`output.presentationMeta` 只持久化 `{ prompt }`。`presentResult` 把这段提示词（meta 缺失时则用面向模型的结果文本）写入 generic 卡片，从不读取 meta 里的 `imageUrl`。`presentCall.rawInput` 与规范值的 `value.imageUrl` 使用压缩标签：原来的 http(s) URL、`session attachment`、或 `data URL`。`data:` 载荷不会写入会话事件、实时 view 或规范值。

## 备选方案

- **meta 里保留 http(s) `imageUrl`，只丢掉 `data:` URL。** 否决：卡片已经展示提示词；把 URL 再复制进 meta 和 view，正是 `data:` 副本漏出去的路径。调用时一个压缩标签就够。
- **提高或特判 WebSocket 帧大小上限。** 否决：这些字节本不该出现在结果事件上。传输层上限仍然会留下兆字节级的持久化日志行。
- **用去掉 `concludeTurn()` 代替缩小结果载荷。** 对本泄漏否决：只要 `data:` URL 还在，meta 再小卡片也会停在 loading。成功后的对话框回复由 [对话框回复说明](2026-08-21-image-to-prompt-dialog-reply.zh.md) 持有。

## 影响

新的成功反推轮次只持久化一份很小的 `tool/result`（提示词文本加上 `{ prompt }` meta）。Web 工具卡片可以从 live mux 帧收尾。已经把 `data:` URL 写进 meta 的旧会话日志仍可回放：`presentResult` 忽略 `meta.imageUrl`，读取 `meta.prompt`。厂商请求不变。

## 测试

包内单元测试断言：会话附件成功路径和显式 `data:` 参数仍会把 `data:` URL POST 给视觉 fixture，同时 `value.imageUrl` / `meta` 保持压缩，且 `presentResult` 不会把旧 meta 里的 `data:` 载荷回显到 view。ACP `vision` 快照已经把 `tool/result.meta` 钉成只有 `{ prompt }`。
