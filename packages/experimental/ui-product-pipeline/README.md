# @deepseek-ai/dsh-experimental-ui-product-pipeline

English | [中文](README.zh.md)

Experimental browser conversation entry for `@deepseek-ai/dsh-experimental-product-pipeline`. It mounts the kernel's generated `./remote` contribution directly, adds the **商品套图** chip and a dock with manual `relativePath`, `workflowId`, optional `onlyMain` / `onlySlots`, and `retryMain`, and renders `productPipeline/job-start` and `productPipeline/job-end` as one conversation Job Node.

Compose it only through [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml):

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

Click **商品套图**, fill the product path, and then select **开始** or send any message. The template field is optional and falls back to `hat-62604171-v1`, the built-in hat template. An empty message is valid while the mode is active. `/product-set <relativePath> [workflowId]` starts the same Host job.

## Model Experience

None, as this browser conversation entry only routes human requests to the Host Remote and renders ignorable job events.

#### KV Cache effect

No effect. The chip intercepts human submission before a model turn and calls the background Remote directly.

## Known Limitations and Deferred Work

- **Overlay only** — this package is experimental and is absent from `dsh-web-app` and `dsh-api-remotes`.
- **Manual folder inputs** — it accepts only a source-root-relative path and a workflow id; there is no directory picker or chat-attachment intake.
- **Terminal-only job view** — the Job Node folds start/end events only; the kernel has no checkpoint API for stage progress.
- **No subject selection or durable job queue** — optional filters are `onlyMain`, `retryMain`, and `onlySlots`; cancellation targets only live in-process work.
