# Agent Note: Port product pipeline onto the 0.1.2 host APIs

Status: implemented

English | [中文](2026-08-29-port-product-onto-main.zh.md)

## Problem

`pipeline` carries generate_image, Image2, image_to_prompt, intent-clarification, and the experimental product-set stack on the 0.1.1-rc.2 host (`dsh-host-apiproxy`, `dsh-client-runtime`, top-level `examples/web-cordis`). Current `main` deleted those packages and retired the examples tree. A trial merge of `main` into `pipeline` produced 117 conflict paths. Rebasing the pipeline commits onto `main`, or merging `main` into `pipeline`, would either fight the new composer/API split or mutate the live product branch.

## Decision

Product work is copied onto a new branch from current `main`. Add-only packages (`packages/media/*`, `packages/client/ui-image2`, `packages/guard/intent-clarification-prompt`, `packages/experimental/{product-pipeline,tool-product-pipeline,ui-product-pipeline}`) are brought over and retargeted. Integration is re-implemented on the current APIs:

- Gallery and Image2 attachment authorization live in `packages/api/session-controller` (`tool/result` `meta.images` and `image2/job-*` `snapshot.slots[].image`), not a restored apiproxy package.
- Image2 blank-session engagement lives in session-controller list/client (`image2/job-start` clears `blank`; `Session.engage()`).
- The Image2 Typert Remote mounts in `packages/api/remotes` Client assembly (`ctx.remote.image2`). Experimental `productPipeline` stays off that assembly and `$mount`s from the overlay UI plugin.
- Composer `+` menu, mixed-file intake, attachment presentation, submit interceptors, and copy-session-id are implemented on the Lexical composer and data-driven `Menu`. The `+` control stays disabled whenever the composer is locked.
- `ImageLightbox` lives in `dsh-client-ui-primitives` so `ui-attachment` and `ui-image2` share the atom; feature plugins do not import each other's values.
- Image bytes resolve through `ctx.uiConversation.imageUrl`. Conversation Nodes register on `ctx.uiConversation.events`. Chat payloads merge `ChatNodeDataMap` on `dsh-client-ui-chat`.
- Experimental product-pipeline UI splits generated-remote `apply` glue (`src/client/index.ts`) from source-safe `mountProductPipelineUi`, matching Agent Teams.
- Loader smokes for `generate_image` and `image_to_prompt` live under each package's `tests/fixtures/loader/`.
- `intent-clarification-prompt` mounts in `dsh-base`. Image generation, Image2, `generate_image`, and `ui-image2` mount in `dsh-web-app`. Experimental product-set packages stay off official bundles and load from `apps/cli/config/examples/product-pipeline/`.
- Generated catalogs, lockfile, i18n pairing dumps, and docs-site graphs are regenerated on the new tree, not copied from `pipeline`.

`pipeline` is left unmodified.

## Alternatives considered

**Merge `main` into `pipeline`.** Rejected: the trial merge was a no-go, and the live product branch must stay a working 0.1.1-rc.2 composition.

**Rebase the pipeline commits onto `main`.** Rejected: most of those commits edit deleted packages or retired examples; replay would rewrite history without recovering a coherent tree.

**Keep-ours the old `ui-conversation` and resurrect `apiproxy`/`runtime`.** Rejected: main already owns the composer, session controller, and BFF split. Product logic has to follow those owners.

## Consequences

Web sessions on this tree get generate_image, Image2, and intent-clarification on the current host. Product-set remains an explicit `--patch` overlay. CLI/TUI do not mount generate_image by default. Attachment reads for gallery and Image2 results are authorized from session-controller event scans.

## Testing

`packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts` covers gallery `meta.images` and Image2 slot authorization. `packages/api/session-controller/tests/session-list-blank.host.spec.ts` and `session.client.spec.ts` cover Image2 engagement. Package tests under `packages/media`, `packages/client/ui-image2`, `packages/client/ui-primitives`, `packages/guard/intent-clarification-prompt`, `packages/experimental/{product-pipeline,ui-product-pipeline}`, and `packages/client/ui-conversation` cover the ported tools, UI, lightbox, overlay mount, and composer intake.
