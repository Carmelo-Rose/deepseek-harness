# @deepseek-ai/dsh-experimental-tool-product-pipeline

English | [中文](README.zh.md)

Model-facing `product_set` Consumer of `ctx.productPipeline`. It starts one product-folder pipeline as a background `ctx.jobs` task (`kind: product-set`), returns a job id immediately, and leaves completion collection to a single `job_output` after the in-session job completion notice. Compose it only through experimental overlays such as [apps/cli/config/examples/product-pipeline/web.cordis.yml](../../../apps/cli/config/examples/product-pipeline/web.cordis.yml). Official bundles must not depend on this package.

## Tool

| Tool | Args | Behavior |
|---|---|---|
| `product_set` | `relativePath` (required); `workflowId?`; `onlyMain?`; `retryMain?`; `onlySlots?` | Validates a non-empty relative path, defaults `workflowId` to `hat-62604171-v1`, starts `ctx.productPipeline.run` through `ctx.jobs`, and returns `{ kind: 'background', jobId }`. The model must wait for the job completion notice, then call `job_output` once — not poll or `wait:true`. Completion output summarizes `publishedRoot`, mains/SKU/slots counts, failures, and warnings. |

## Config

`product_set` takes no configuration. Vendor URLs and product roots live on `ctx.productPipeline`.

## Model Experience

### Tool schema

#### What the model sees

Generated [`product_set` schema](../../../docs/tool-catalog.md#deepseek-aidsh-experimental-tool-product-pipeline). The description tells the model to call this tool for prompts such as `请制作商品套图：<relativePath>`, acknowledge the background start, wait for the in-session completion notice, and collect with one `job_output` (no busy-poll, no `wait:true`).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Plugin dispose removes the schema and invalidates reuse from the first changed schema token.

### Tool result

#### What the model sees

Successful start renders `started background product-set job <id>; wait for the in-session completion notice, then call job_output once`. Failures such as a blank `relativePath` or missing `ctx.jobs` produce an `Error:` result with `isError`. After the completion notice, `job_output` returns the published-root and failure summary text.

#### Token effect

Only the retained start ack, job notice, or collected output adds tokens; resent until compaction.

#### KV Cache effect

Append-only; results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **Overlay only** — experimental isolation forbids official bundles from depending on this package.
- **Requires jobs controller** — background admission needs `@deepseek-ai/dsh-jobs` and `@deepseek-ai/dsh-tool-jobs` in the same composition.
- **No stage progress** — the tool reports only start ack and terminal job output; humans can watch `ui-jobs` elapsed status. Kernel stage timing stays in Host logs (`product-pipeline.timing`), not in model context.
