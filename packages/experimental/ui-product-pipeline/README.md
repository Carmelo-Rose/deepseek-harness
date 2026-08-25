# @deepseek-ai/dsh-experimental-ui-product-pipeline

English | [中文](README.zh.md)

Experimental browser conversation entry for `@deepseek-ai/dsh-experimental-product-pipeline`. It mounts the kernel's generated `./remote` contribution directly, adds the **商品套图** chip and a structured dock for `relativePath`, an optional template, and advanced `onlyMain` / `onlySlots` / `retryMain` controls. It renders `productPipeline/job-start` and `productPipeline/job-end` as one conversation Job Node with an output-directory action.

Compose it only through [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml):

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

Click **商品套图**, fill the product path, and select **开始生成商品套图** or send any message. The template field is optional and falls back to `hat-62604171-v1`, the built-in hat template; advanced rerun fields stay collapsed until needed. An empty message is valid while the mode is active. The terminal Job Node presents the status, request summary, and published output directory. On a loopback connection whose Host reports `canOpenPath`, **打开输出文件夹** hands that published directory to the native opener; other sessions retain **复制输出路径** without presenting a nonfunctional open action. `/product-set <relativePath> [workflowId]` starts the same Host job.

## Model Experience

None, as this browser conversation entry only routes human requests to the Host Remote and renders ignorable job events.

#### KV Cache effect

No effect. The chip intercepts human submission before a model turn and calls the background Remote directly.

## Known Limitations and Deferred Work

- **Overlay only** — this package is experimental and is absent from `dsh-web-app` and `dsh-api-remotes`.
- **Source-root-relative input** — it accepts only a source-root-relative path and optional workflow id; there is no directory picker or chat-attachment intake.
- **Terminal-only job view** — the Job Node folds start/end events only; the kernel has no checkpoint API for stage progress. The output-folder action is available only when the local Host can open native paths.
- **No subject selection or durable job queue** — optional filters are `onlyMain`, `retryMain`, and `onlySlots`; cancellation targets only live in-process work.
