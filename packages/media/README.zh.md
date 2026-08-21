# media/ — 面向模型的媒体理解工具

[English](README.md) | 中文

单一职责的面向模型工具，各自调用一个外部媒体理解 API。每个包拥有自己的工具和厂商端点配置；由于目前每个工具只有一个提供方，尚未共享能力 seam。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.md) | `image_to_prompt`：通过视觉 API 把图片 URL 反推为文生图提示词 | （注册到 `ctx.tools`） |

当同一工具出现第二个提供方时，按[能力 seam](../../docs/architecture.md#capability-seams)拆分为 Service Definition / Service Provider / Consumer。
