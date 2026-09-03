# Agent Note: 图片反推 Web 转正

Status: implemented

[English](2026-09-03-image-to-prompt-web-promotion.md) | 中文

## 问题

`image_to_prompt` 已是公开包，但只有 product-pipeline overlay 会挂载它。`dsh-web-app` 接入该工具后，overlay 会带来重复 entry；而且在没有部署凭据时，该包还可能发送编译进来的凭据。Web 用户也没有能准备附图请求的输入框操作。

## 决策

`dsh-web-app` 以 `ARK_API_KEY` 挂载 `tool-image-to-prompt`，并把 `ui-image-to-prompt` 加入浏览器 roster。工具接受非空的字面量 `apiKey` 或配置的环境变量，否则会在厂商请求前失败。product-pipeline overlay 改为 patch 官方 row 的部署专用端点，而不是插入第二条 row。

`ui-image-to-prompt` 持有一个本地化的 `conversation.input.left` chip。选择它会把 locale 持有的反推请求写入草稿并选中共享的 composer focus；添加图片和提交仍是普通用户操作。

## 备选方案

- **为本地便利保留编译凭据** — 否决，因为默认随包发布的工具不能包含可部署的厂商凭据；缺少配置必须在网络 I/O 前可见。
- **让 overlay insertion 与 bundle row 并存** — 否决，因为 Cordis patch 会保留两条相同 id 的 row，而不是以其中一条替换另一条。
- **增加工具专用的 hero 操作** — 否决，因为 composer tool row 已是现有扩展点，并让通用对话 UI 不依赖这个工具。

## 影响

Web profile 默认公开图片反推，但未配置 `ARK_API_KEY` 时会产生明确工具错误，不会发出厂商请求。product-pipeline 部署保留其专用端点配置。组件与 Loader 组合测试固定 chip 草稿、focus 路由与释放；工具测试固定凭据拒绝发生在 `fetch` 之前。
