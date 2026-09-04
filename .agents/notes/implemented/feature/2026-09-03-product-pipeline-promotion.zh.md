# Agent Note: Product-pipeline promotion

Status: implemented

[English](2026-09-03-product-pipeline-promotion.md) | 中文

## 问题

商品套图流水线以三个私有 `@deepseek-ai/dsh-experimental-*` 包交付——`product-pipeline` 内核、`tool-product-pipeline` 模型工具、`ui-product-pipeline` Web chip——尽管这条流水线已经在为一个真实卖家跑生产。`experimental-` 前缀和 `private: true` 已经不符实际，这些包不在 tool 与 config catalog 里，而[内核 Agent Note](2026-08-22-product-pipeline-kernel.zh.md)在内核及其后续八篇笔记都已交付之后，仍停在 `proposed/`。

与 [`image_to_prompt`](2026-09-03-image-to-prompt-web-promotion.zh.md) 不同，这条流水线不能塞进默认 `web-app` roster：缺少 `sourceRoot` / `detailRoot`（必填的绝对文件系统路径，无合理默认）、`comfyUrl`（一个 ComfyUI 部署）、`gatewayUrl` + `TOOLBOX_TOKEN`（Toolbox `product_cutout` 网关）时，首次 `run` 会响亮失败。模型工具还需要一个 `ctx.jobs` 控制器，而 `web-app` 有意在 agent preset 之后关掉了 `tool-jobs`。

## 决策

三个包从 `packages/experimental/` 迁到 `packages/media/`，去掉 `experimental-` npm 前缀（`@deepseek-ai/dsh-product-pipeline`、`@deepseek-ai/dsh-tool-product-pipeline`、`@deepseek-ai/dsh-ui-product-pipeline`），移除 `private: true`，加上 `publishConfig.access: public`。所有 import、`tsconfig` path、catalog manifest 条目和 Agent Note 事实在同一次改动里更新。[内核 Agent Note](2026-08-22-product-pipeline-kernel.zh.md) 迁入 `implemented/`。

这些包**不**进默认 `web-app` bundle roster。它们继续通过 [`examples/web-cordis/product-pipeline.cordis.yml`](../../../../examples/web-cordis/product-pipeline.cordis.yml) overlay 挂载——该 overlay 已经重新打开 `tool-jobs` 并提供部署相关配置。按 [`packages/experimental/AGENTS.md`](../../../../packages/experimental/AGENTS.md)，"转正"指的是换分组、换包名、原子更新所有引用；它不要求进 release bundle，而一个只有 overlay 显式加载的正式包是受支持的状态。

`tool-dewu-bridge` 和 `tool-dewu-sourcing` 留在 experimental。它们绑死在一台机器上——一个和 USB 连接的手机同机的 `bridge.py`，以及一个 CDP 附着的人工登录 Chrome——不属于 `product_set`。

## 备选方案

**像 `image_to_prompt` 那样把这几行插进默认 `web-app` roster。** 否决：`sourceRoot` / `detailRoot` 没有可用默认值，任何一台 `dsh web` 都会显示一个点一下就响亮失败的「商品套图」chip；而且这个挂载会强制为每个 Web 会话重开 `tool-jobs`——关于后台任务的产品判断不该夹在一次改名里。以后可以单独 review 一次改动来加这个挂载，如果接受这个取舍。

**三个包全部留在 experimental。** 否决：流水线在跑生产，`experimental-` / `private` 声明与实际不符，包不在 catalog 里，而且内核的奠基笔记事实上已经 implemented。

**只转 `tool-product-pipeline` 和 `ui-product-pipeline`，内核留 experimental。** 否决：release 包不得依赖 experimental 包，而这三个是严格的依赖链（`tool` 和 `ui` 都 peer-depend 内核）。

## 影响

三个包进入 release 家族：可发布、以非 experimental 名字列入 tool 与 config catalog、以新包名注册进 invariant registry。overlay 是唯一的组合点，其中的行现在写的是转正后的包名。默认 `web-app` 与 headless profile 不变——没有新的默认工具，`tool-jobs` 在那里仍关着。`packages/experimental/` 不再有 product-pipeline 三件套。

验证：`pnpm gen-tool-catalog` 和 `pnpm gen-cordis-catalog` 重新生成 catalog；`pnpm run verify-translation-pairing --write` 重新记录迁移过的 README 和笔记；包测试套件（`packages/media/product-pipeline/tests`、`packages/media/tool-product-pipeline/tests`、`packages/media/ui-product-pipeline/tests`）在迁移后照常通过。
