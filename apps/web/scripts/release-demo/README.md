---
description: "Record a product-set walkthrough in an isolated DSH Web instance, edit a local review copy and verify generated images."
kind: tutorial
---

# Record a release demo

English | [中文](README.zh.md)

Run these commands from the repository root with built Web artifacts, Node.js 24.9 or later, pnpm, Playwright Chromium, Chinese fonts and FFmpeg with libx264, zoompan and overlay. Only the recording machine needs these tools. Install the browser with `pnpm --dir apps/web exec playwright install chromium` if needed.

## Record a walkthrough

```sh
pnpm --dir apps/web run demo:release --date 2026-12-14 --layout dialog
```

Each run starts a loopback-only `dsh web` on a random port with its own workspace, configuration and browser session under `.local/release-demos/`. The default walkthrough uses the cap template preview as a sample, selects the product and full set, previews the template and fills the composer. It leaves the message unsent. Substitute the announcement date and choose `card` (default) or `dialog`.

## Record or reuse generated images

Live recording sends data to model and image services and may incur charges. Run the first command only with authorization. Configure the product-set model and image services and provide `DEEPSEEK_API_KEY`, `COMFYUI_URL`, `TOOLBOX_GATEWAY_URL` and `TOOLBOX_TOKEN` in the process environment. See [product-set configuration](../../../../examples/web-cordis/product-pipeline.env.example). Use a directory containing only authorized JPG, JPEG or PNG photos of the blue cap. Replace the example paths with absolute paths.

```sh
pnpm --dir apps/web run demo:release --date 2026-12-14 --input "/photos/cap" --live --allow-paid
pnpm --dir apps/web run demo:release --date 2026-12-14 --input "/photos/cap" --reuse "/takes/product-set-XXXXXX"
```

Live recording waits up to 45 minutes and looks up the result card's job ID in the isolated JSON store. All three branches must succeed. For reuse, point to the previous live take. The recorder matches source filenames and SHA-256 hashes, template files, product code, range, parameters, prompt and each delivered file. Missing, mismatched or partial results stop the run. Reuse never submits a generation request. The last shot shows one image from each branch and labels previously generated examples.

## Recut and review

```sh
pnpm --dir apps/web run demo:release --recut "/takes/product-set-XXXXXX" --date 2026-12-14 --speed 1.25
```

Put `--recut` first. It uses a completed take's frames and timeline to produce another edit without launching DSH. Choose 1, 1.25, 1.5 or 2 for playback speed. The final hold stays at normal speed. Captions disclose acceleration and skipped waits.

- Each take retains `raw.mp4`, `frames/`, `timeline.json`, `request.json` and, for generated results, `result.json` and `output/`. Keep raw footage, sessions, host credentials and local paths private. Never upload the whole take.
- Each completed `review-*/release-media/<date>/product-set/` contains a silent MP4 and JPEG poster. The review directory holds one draft announcement entry in `announcement.json` and duration, mode and checksums in `review.json`. Interrupted captures and failed edits leave ineligible working files. Check the existing job before repeating an interrupted paid submission.
- Use only isolated previews before review. Inspect captions, image provenance, privacy, loop boundaries and legibility at card size. The command does not edit production announcements, upload assets or grant release approval.
