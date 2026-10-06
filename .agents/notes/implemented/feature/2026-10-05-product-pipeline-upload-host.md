# Agent Note: Product-pipeline upload Hosts

Status: implemented

English | [中文](2026-10-05-product-pipeline-upload-host.zh.md)

## Problem

Of the Web media plugins, only the product set still needed the LAN. The other plugins already ship in the public web-app bundle and run on a cloud `dsh web`. The [kernel](2026-08-22-product-pipeline-kernel.md) reads originals from `sourceRoot` and publishes into `detailRoot`, and both are paths on the shared NAS (`\\192.168.1.99\picture`). Its result reaches the operator only as that path, in the [`成品目录` fence](2026-09-19-product-set-output-directory-copy.md). A cloud Host can neither read the originals nor hand back the finished set.

The GPU steps are a separate dependency: ComfyUI WhiteField (`192.168.1.198:8188`) and the Toolbox `product_cutout` gateway (`:8100`). Both are already HTTP upload, submit, poll, and download APIs, so reaching them is only a network question.

## Decision

Keep the kernel's run, publish, and recovery path unchanged, and let an upload Host fill the same folder shapes from the browser.

- **`uploadFolder`.** A new kernel Config field names one of `browseFolders`. Plugin load refuses any other value. With it set, uploaded originals land at `<sourceRoot>/<uploadFolder>/<code>/原图/`. `listCandidates`, `resolveRunFolders`, the `flat` layout, parameter history, and `.dsh-images` recovery treat that folder like any other product folder. `maxUploadBytes` (50 MiB) caps each file and `maxUploadFiles` (60) caps each batch.
- **Upload in batches.** `POST /api/product-pipeline/upload` is mounted on the Connection Fetch registry only when `uploadFolder` is set.
  - Each request streams one JPG/JPEG/PNG into the hidden `<code>/.upload-<uploadId>/` folder.
  - An oversized file is cut off with 413 and leaves no partial file behind.
  - The `commitUpload` Remote checks the batch: it must not be empty, exceed `maxUploadFiles`, or hold two files with the same stem. It then swaps the batch in as `原图/` through the existing `atomicPublish`. A re-upload therefore replaces the originals as one unit.
  - `commitUpload` refuses while a run in this Host is reading that source folder; `run` counts in-flight runs per source folder.
  - `discardUpload` drops a failed batch.
- **Download.** `GET|HEAD /api/product-pipeline/download?relativePath=` is mounted on every Host with a Connection.
  - It resolves the output folder through the same mapping `run` uses (`resolveOutputFolder`, split out of `resolveRunFolders`).
  - It streams the top-level files plus `主图/`, `SKU/`, and `images/` as a stored (uncompressed) fflate ZIP, waiting for the client to pull before reading more.
  - Hidden entries are skipped, so `.dsh-images`, publish stages, and `.dsh-template.json` stay on the Host. Transient `*.backup-*` siblings are not on the list of included folders.
  - Errors carry validation reasons, never Host paths.
- **Capabilities and delivery.**
  - The `capabilities` Remote returns the document-relative download route, plus the upload route, folder, and limits when uploads are on. The Host stays the only owner of the route strings.
  - The kernel exposes `delivery` (`path` | `download`) and `downloadHref(relativePath)`. On `download` Hosts, `product_set` replaces the `成品目录` fence with a `成品下载：[<code>.zip](…)` line, and its description tells the model to relay that line instead. Path Hosts keep the existing description and output exactly.
- **Panel.**
  - The chip reads `capabilities` once per page.
  - Each product with output gets a 下载成品 link.
  - The upload folder's code list starts with an upload box. It takes a product code and either files or a whole product folder; for a folder, only its `原图/` images are kept and its name becomes the code. The box uploads under one batch id (with a `getRandomValues` UUID fallback for insecure origins), commits, then refreshes the list and selects the product.
  - The panel cannot be dismissed while a batch is in flight.
  - A Host that cannot answer `capabilities` keeps the drive-only panel.
- **Deployment.** [`product-pipeline-cloud.cordis.yml`](../../../../examples/web-cordis/product-pipeline-cloud.cordis.yml) composes only the three product-set packages and `tool-jobs`, with `上传/商品` as both browse and upload folder and `flat` output. Its [env example](../../../../examples/web-cordis/product-pipeline-cloud.env.example) reaches ComfyUI and the gateway at `127.0.0.1:18188/18100`. The GPU machine dials out with frpc, and frps on the cloud Host binds the forwarded ports to loopback, so neither service is exposed publicly.

## Alternatives considered

- **Session attachments as input and output.** Rejected for this step. Every page would need a per-session receipt and `tool/result.meta` plumbing. The kernel would also need a second, folder-free ingestion path beside `sourceRoot`, and parameter history and recovery are keyed on folders.
- **A NAS↔object-storage sync service.** Rejected. It adds a resident LAN process and a consistency problem, while the operators' real need is "upload a product, download the set".
- **Cloud GPU, or replacing WhiteField with a hosted API.** Deferred. The custom WhiteField nodes and the calibrated QA gate live only on the AILAB ComfyUI.

## Consequences

- LAN Hosts gain the ZIP link and nothing else changes for them. The `product_set` description and the job output on path Hosts stay byte-identical.
- An upload Host shares one `uploadFolder` across its operators, as the NAS is shared today, and nothing prunes uploads or outputs.
- The WhiteField-before-cutout GPU lock is per process. A LAN Host and a tunnelled cloud Host on the same 2080 Ti can overlap, and a gateway-side lock is the follow-up if that shows up.
- Upload speed to the GPU is bounded by the GPU machine's tunnel bandwidth.

## Testing

- `product-pipeline/tests/upload.spec.ts` covers:
  - name, code, and batch-id validation;
  - the 413 cut-off;
  - the atomic swap and the refusals that leave `原图/` intact;
  - discard;
  - batch folders staying out of the candidate list;
  - route status codes.
- `download.spec.ts` covers the archive contents and exclusions, HEAD, 404, 400, and the RFC 6266 file name.
- `product-pipeline-remote.spec.ts` covers:
  - the Remote list;
  - `capabilities`, `delivery`, and `downloadHref` on both kinds of Host;
  - a commit that becomes a listed product;
  - the refusal while a run holds the source folder;
  - the load-time `uploadFolder` check.
- `tool.spec.ts` covers the upload-Host description and the 成品下载 line.
- `ui-product-pipeline` client specs cover:
  - the upload box flow (filtering, blockers, progress, refresh-and-select, failure);
  - the download link on drive Hosts;
  - the helpers (folder scoping, UUID fallback, the batch protocol and its discard path).
