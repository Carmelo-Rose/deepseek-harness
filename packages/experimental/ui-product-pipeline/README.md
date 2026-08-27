# @deepseek-ai/dsh-experimental-ui-product-pipeline

English | [中文](README.zh.md)

Experimental browser conversation entry for `@deepseek-ai/dsh-experimental-product-pipeline`. It mounts the kernel's generated `./remote` contribution, keeps the **商品套图** chip, and opens a dock that lists network-drive product folders from Remote `listCandidates`. Choosing a folder submits the ordinary user message `请制作商品套图：{relativePath}` so the agent can call `product_set`.

Compose it only through [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml):

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

Click **商品套图**, pick a folder that contains `原图/`, and the composer submits the prompt automatically. Progress and results come from the model-visible `product_set` tool and `job_output`, not from a dedicated Job Conversation Node. `/product-set` remains available on the Host for headless recovery.

## Model Experience

None, as this UI package contributes no model-facing schema or result; the chip only produces a user message, while those surfaces belong to `@deepseek-ai/dsh-experimental-tool-product-pipeline`.

#### KV Cache effect

No direct effect. The submitted user message enters the next model request like any other human turn.

## Known Limitations and Deferred Work

- **Overlay only** — this package is experimental and is absent from `dsh-web-app` and `dsh-api-remotes`.
- **Candidate listing depth** — `listCandidates` walks a bounded depth under `sourceRoot` and skips hidden directory names; very deep trees may omit folders.
- **No advanced filter UI** — retries with `onlyMain` / `onlySlots` happen through follow-up conversation with the agent tool, not a structured dock.
