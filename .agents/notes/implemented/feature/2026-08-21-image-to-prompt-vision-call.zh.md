# Agent Note：图片反推视觉调用填入现有插件

Status: implemented

[English](2026-08-21-image-to-prompt-vision-call.md) | 中文

## 问题

`packages/media/tool-image-to-prompt` 骨架已交付 Cordis 注册、配置、schema 与展示逻辑，但 `callVisionApi()` 仍是抛异常的占位实现。图片反推业务已在 trae 分支跑通（即该分支的 workbench `tool-image-to-prompt` 包），但该分支还捆绑了创作工具组装（生图、toolbox GPU 网关、Web 创作菜单），本 harness 并不需要这些。

## 决策

只把工具业务迁入现有的 `packages/media/tool-image-to-prompt` 包，不复制 workbench 组或其创作工具 bundle。该插件保持为可选、单一职责的工具包：需要它的 profile 在 `cordis.yml` 中加一行即可，且**不挂入 `dsh-base`**（避免在无密钥环境中广告该工具；trae 后来也把同组工具改成了可选 bundle）。

### 迁移后的调用

`callVisionApi()` 发起 `POST {baseUrl}/chat/completions`，携带 `Authorization: Bearer`、固定的中文反推指令，以及以 `image_url` 内容形式提供的图片 URL（外加可选的 `focus` 文本）。Config 合并两边分支字段，全部可在 `cordis.yml` 中修改：

| 字段 | 默认值 |
|---|---|
| `baseUrl` | `https://ark.cn-beijing.volces.com/api/v3` |
| `apiKey` | 省略（随后 `$apiKeyEnv`，再随后仅供测试的内置 key） |
| `apiKeyEnv` | `VISION_API_KEY` |
| `model` | `doubao-seed-1-6-vision-250815` |
| `maxTokens` | `1024` |
| `timeoutMs` | `120000` |

fetch 设置 `redirect: 'error'`（与 `dsh-web-search-exa` 一致）。abort 原样抛出，因此取消不会被改写成厂商故障。在读取 `choices[0].message.content` 之前，厂商 JSON 由 Schemastery schema 校验——不使用 `as ChatCompletion` 类型断言。`message.content` 可以是字符串或 `{ type, text }` 片段数组。骨架的 `language` 参数替换为 `focus`：指令始终产出一条中文提示词，`focus` 会追加一行「特别侧重」。缺 key（显式空 `apiKey` 且环境变量为空）、非 2xx 状态、响应体不可处理或非法 JSON、空 completion 均抛错，注册表将该调用标记为 `isError`。成功调用不结束轮次，因此会话对话框模型可以回复（[对话框回复说明](../bug-fix/2026-08-21-image-to-prompt-dialog-reply.zh.md)）。端点与密钥由 [Ark 反推默认配置说明](2026-08-21-image-to-prompt-ark-defaults.zh.md) 持有。

### 测试

包内单元测试 mock `fetch`，钉住请求体、校验后的响应路径以及每个失败分支（含 redirect 拒绝、非法 JSON 与 abort 原样抛出）。真实的 Loader 组合测试通过组装后的应用启动插件，并针对本地回环视觉 fixture 服务运行。组装后的 ACP 快照场景 `vision` 以无密钥方式重放模型回合，针对同一回环 fixture 重新执行真实 HTTP 请求，并钉住工具 schema、转录与会话日志。其 tool-schema pin 是独立的；系统提示词沿用默认 ACP 的 `text-turn` pin，因为本 overlay 不注册 prompt section。

## 备选方案

- **整组复制 workbench** — 会带入创作工具组装、GPU 网关和 Web 菜单，它们是产品组装而非本工具业务。
- **保留 `language: zh|en`** — trae 指令固定为中文，骨架的语言开关描述的是本端口并未实现的行为。
- **挂入 `dsh-base`** — 会在无密钥的默认组合中广告一个依赖密钥的工具。

## 影响

`packages/media/tool-image-to-prompt` 是新 `media/` 包组下完整、独立的工具插件。`docs/tool-catalog.md` / `docs/config-catalog.md` 生成器及其中文对照版本收录其 schema 与配置。回环 fixture 测试显式传入空 `apiKey`，因此不会用到仅供测试的内置 key。
