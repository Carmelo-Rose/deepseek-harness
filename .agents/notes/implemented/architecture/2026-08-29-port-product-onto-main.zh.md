# Agent Note: 将产品流水线移植到 0.1.2 Host API

Status: implemented

[English](2026-08-29-port-product-onto-main.md) | 中文

## Problem

`pipeline` 上的 generate_image、Image2、image_to_prompt、intent-clarification 与实验商品套图栈仍挂在 0.1.1-rc.2 Host（`dsh-host-apiproxy`、`dsh-client-runtime`、顶层 `examples/web-cordis`）。当前 `main` 已删除这些包并退役 examples 树。把 `main` 合进 `pipeline` 的试合并产生 117 个冲突路径。把 pipeline 提交 rebase 到 `main`，或把 `main` 合进 `pipeline`，要么会与新的 composer/API 拆分打架，要么会改动仍在使用的产品分支。

## Decision

产品工作复制到从当前 `main` 拉出的新分支。只增不改的包（`packages/media/*`、`packages/client/ui-image2`、`packages/guard/intent-clarification-prompt`、`packages/experimental/{product-pipeline,tool-product-pipeline,ui-product-pipeline}`）先搬过来再改导入。集成在当前 API 上重做：

- 画廊与 Image2 附件鉴权落在 `packages/api/session-controller`（`tool/result` 的 `meta.images` 与 `image2/job-*` 的 `snapshot.slots[].image`），不复活 apiproxy 包。
- Image2 空白会话参与落在 session-controller 的列表/客户端（`image2/job-start` 清除 `blank`；`Session.engage()`）。
- Image2 Typert Remote 挂在 `packages/api/remotes` 的 Client 组装（`ctx.remote.image2`）。实验 `productPipeline` 不进该组装，由 overlay UI 插件自行 `$mount`。
- Composer 的 `+` 菜单、混合文件摄入、附件呈现、提交拦截器与复制会话 ID 做在 Lexical composer 与数据驱动 `Menu` 上。composer 锁定时 `+` 保持禁用。
- `ImageLightbox` 放在 `dsh-client-ui-primitives`，供 `ui-attachment` 与 `ui-image2` 共用；功能插件不互相导入运行时值。
- 图片字节经 `ctx.uiConversation.imageUrl` 解析。Conversation Node 注册到 `ctx.uiConversation.events`。Chat 载荷在 `dsh-client-ui-chat` 上合并 `ChatNodeDataMap`。
- 实验商品套图 UI 把生成式 Remote 的 `apply` 胶水（`src/client/index.ts`）与源码可测的 `mountProductPipelineUi` 拆开，与 Agent Teams 相同。
- `generate_image` 与 `image_to_prompt` 的 Loader smoke 放在各包 `tests/fixtures/loader/`。
- `intent-clarification-prompt` 挂在 `dsh-base`。图像生成、Image2、`generate_image` 与 `ui-image2` 挂在 `dsh-web-app`。实验商品套图包不进正式 bundle，从 `apps/cli/config/examples/product-pipeline/` 加载。
- 生成目录、lockfile、i18n pairing dump 与文档站图在新树上重新生成，不从 `pipeline` 拷贝。

`pipeline` 保持未改动。

## Alternatives considered

**把 `main` 合进 `pipeline`。** 否决：试合并已失败，且正在使用的产品分支必须保持可工作的 0.1.1-rc.2 组合。

**把 pipeline 提交 rebase 到 `main`。** 否决：那些提交大多编辑已删除的包或退役的 examples；重放会改写历史，却得不到一致的树。

**keep-ours 旧 `ui-conversation` 并复活 `apiproxy`/`runtime`。** 否决：main 已经拥有 composer、session controller 与 BFF 拆分。产品逻辑必须跟随这些所有者。

## Consequences

此树上的 Web 会话在当前 Host 上获得 generate_image、Image2 与 intent-clarification。商品套图仍是显式 `--patch` overlay。CLI/TUI 默认不挂 generate_image。画廊与 Image2 结果的附件读取由 session-controller 的事件扫描授权。

## Testing

`packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts` 覆盖画廊 `meta.images` 与 Image2 槽鉴权。`packages/api/session-controller/tests/session-list-blank.host.spec.ts` 与 `session.client.spec.ts` 覆盖 Image2 参与。`packages/media`、`packages/client/ui-image2`、`packages/client/ui-primitives`、`packages/guard/intent-clarification-prompt`、`packages/experimental/{product-pipeline,ui-product-pipeline}` 与 `packages/client/ui-conversation` 下的包测试覆盖移植后的工具、UI、灯箱、overlay 挂载与 composer 摄入。
