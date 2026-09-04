# Agent Note: Product-pipeline promotion

Status: implemented

English | [中文](2026-09-03-product-pipeline-promotion.zh.md)

## Problem

The product-set pipeline shipped as three private `@deepseek-ai/dsh-experimental-*` packages — the `product-pipeline` kernel, the `tool-product-pipeline` model tool, and the `ui-product-pipeline` Web chip — even though the pipeline runs in production for a live seller. The `experimental-` prefix and `private: true` no longer matched reality, the packages were absent from the tool and config catalogs, and the [kernel Agent Note](2026-08-22-product-pipeline-kernel.md) still sat in `proposed/` after the kernel and eight follow-on notes had shipped.

Unlike [`image_to_prompt`](2026-09-03-image-to-prompt-web-promotion.md), the pipeline cannot be dropped into the default `web-app` roster: its first `run` fails loud without `sourceRoot` / `detailRoot` (mandatory absolute filesystem paths with no sensible default), `comfyUrl` (a ComfyUI deployment), and `gatewayUrl` + `TOOLBOX_TOKEN` (the Toolbox `product_cutout` gateway). The model tool also needs a `ctx.jobs` controller, and `web-app` disables `tool-jobs` on purpose behind agent presets.

## Decision

The three packages move from `packages/experimental/` to `packages/media/`, drop the `experimental-` npm prefix (`@deepseek-ai/dsh-product-pipeline`, `@deepseek-ai/dsh-tool-product-pipeline`, `@deepseek-ai/dsh-ui-product-pipeline`), remove `private: true`, and add `publishConfig.access: public`. Every import, `tsconfig` path, catalog manifest entry, and Agent Note fact updates in the same change. The [kernel Agent Note](2026-08-22-product-pipeline-kernel.md) moves to `implemented/`.

The packages do **not** join the default `web-app` bundle roster. They stay mounted through the [`examples/web-cordis/product-pipeline.cordis.yml`](../../../../examples/web-cordis/product-pipeline.cordis.yml) overlay, which already re-enables `tool-jobs` and supplies the deployment-specific config. Promotion under [`packages/experimental/AGENTS.md`](../../../../packages/experimental/AGENTS.md) means group placement plus name change plus atomic reference updates; it does not require a release-bundle mount, and a released package that only overlays load explicitly is a supported state.

`tool-dewu-bridge` and `tool-dewu-sourcing` stay experimental. They are bespoke to one machine — a `bridge.py` co-located with a tethered phone and a CDP-attached hand-logged-in Chrome — and are not part of `product_set`.

## Alternatives considered

**Insert the rows into the default `web-app` roster, like `image_to_prompt`.** Rejected: `sourceRoot` / `detailRoot` have no working default, so every `dsh web` anywhere would show a **商品套图** chip that fails loud on first use, and the mount would force re-enabling `tool-jobs` for every Web session — a product decision about background jobs that should not ride inside a rename. A later, separately reviewed change can add the mount if that trade-off is accepted.

**Leave all three packages experimental.** Rejected: the pipeline is in production, the `experimental-` / `private` declarations misrepresent it, the packages were missing from the catalogs, and the kernel's foundational note was already implemented in fact.

**Promote `tool-product-pipeline` and `ui-product-pipeline` but keep the kernel experimental.** Rejected: release packages must not depend on experimental ones, and the trio is a strict dependency chain (`tool` and `ui` both peer-depend on the kernel).

## Consequences

The three packages are in the release family: publishable, listed in the tool and config catalogs under non-experimental names, and registered with the invariant registry under the new package names. The overlay is the single composition point, and its rows now name the promoted packages. The default `web-app` and headless profiles are unchanged — no new default tool, and `tool-jobs` stays disabled there. `packages/experimental/` no longer contains a product-pipeline trio.

Verification: `pnpm gen-tool-catalog` and `pnpm gen-cordis-catalog` regenerate the catalogs; `pnpm run verify-translation-pairing --write` re-records the moved READMEs and notes; the package test suites (`packages/media/product-pipeline/tests`, `packages/media/tool-product-pipeline/tests`, `packages/media/ui-product-pipeline/tests`) run unchanged after the move.
