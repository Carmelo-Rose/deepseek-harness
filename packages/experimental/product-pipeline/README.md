# @deepseek-ai/dsh-experimental-product-pipeline

English | [中文](README.zh.md)

Host kernel for product-set generation (`ctx.productPipeline`). It validates one folder run, then cutouts, WhiteField main and SKU images, and (once later slices land) paid detail slots through `ctx.imageGeneration`, layouts, and atomic publish into `detailRoot`. The [product-pipeline kernel Agent Note](../../../.agents/notes/proposed/feature/2026-08-22-product-pipeline-kernel.md) owns the migration boundary. This package is experimental: official bundles must not depend on it.

## Service

| Method | Behavior |
|---|---|
| `run(request)` | Validates `relativePath` inside `sourceRoot`, `workflowId` as one path segment, and optional `onlyMain` stems as file names. Requires `sourceFolder/原图`. Prepares cutouts and white masters, classifies colourways, writes WhiteField V1 800×800 mains (keep shadow) and SKU 800×800 squares (deshadow, recut, compose) into a per-run staging directory. Does not publish to `detailRoot` and does not run paid slots or layouts. `request.signal` already aborted rejects with that abort reason. Combined with Config `timeoutMs` (default 3600000). |

There is no `modelPairId` and no UI `folderId`. Missing `comfyUrl` and `gatewayUrl` do not fail plugin load. The ComfyUI client (`src/comfyui.ts`) and Toolbox `product_cutout` client (`src/cutout.ts`) fail loud on first use when `comfyUrl`, `workflowsDir`, `gatewayUrl`, or the env named by `gatewayTokenEnv` is unset. They send `x-toolbox-token` only — no Workbench tenant headers. Packaged workflow JSON lives in `workflows/` (`product-main-image.json`, `product-sku-field.json`); runtime still reads Config `workflowsDir`, never `process.cwd()`.

## Config

| Key | Default | Meaning |
|---|---|---|
| `sourceRoot` | omitted | Absolute root of product source folders. First `run` fails loud when unset. |
| `detailRoot` | omitted | Absolute root of published 主图/SKU/images trees. |
| `comfyUrl` | omitted | ComfyUI base URL. |
| `comfyTimeoutMs` | `600000` | Per-job ComfyUI budget (ms). |
| `workflowsDir` | omitted | Directory of ComfyUI workflow JSON files. Runtime reads this path, never `process.cwd()`. |
| `gatewayUrl` | omitted | Toolbox gateway base URL for `product_cutout`. |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | Environment variable holding the Toolbox gateway token. No Workbench tenant headers. |
| `templatesDir` | omitted | Directory of template bundles keyed by `workflowId`. Runtime reads this path, never `process.cwd()`. |
| `activeFolders` | `4` | Concurrent product folders; ceiling 4. |
| `perFolderCutouts` | `6` | Cutouts in flight for one folder; ceiling 6. |
| `globalCutouts` | `12` | Cutouts in flight across folders; ceiling 12. |
| `timeoutMs` | `3600000` | Whole-run budget (ms). Covers multi-frame Comfy + cutout + later paid slots. Not the Workbench 5-minute single paid-slot value. |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-experimental-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
    workflowsDir: /opt/dsh/comfyui-workflows
    templatesDir: /opt/dsh/product-pipeline
```

The service injects `imageGeneration`. A composition without that service does not activate it.

## Model Experience

None, as this Host kernel writes product image files and registers no prompt, schema, or model-visible session event.

#### KV Cache effect

The kernel contributes no model context; paid slots, when implemented, are separate `imageGeneration` requests whose tokens belong to that vendor kernel.

## Known Limitations and Deferred Work

- **No atomic publish** — `run` writes `主图/` and `SKU/` under a temp staging directory; `detailRoot` is unused until the publish slice.
- **Images branch not run** — paid slots and `02/09/10/11` layouts are later work; a successful `run` today is prepare + main V1 + SKU only.
- **No official-bundle mount** — experimental isolation forbids `dsh-base` and `web-app` from depending on this package; an `examples/` overlay is the intended composition.
- **No subject library** — paid slots omit `modelPairId` and identity reference images; model consistency across slots is not guaranteed.
- **Main image V1 only** — calibrated-shadow V2 is out of this kernel.
