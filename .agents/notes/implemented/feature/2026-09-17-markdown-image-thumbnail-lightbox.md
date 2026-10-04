# Agent Note: Markdown images render as thumbnails with click-to-enlarge

Status: implemented

English | [中文](2026-09-17-markdown-image-thumbnail-lightbox.zh.md)

## Problem

Assistant Markdown images (remote HTTP(S) and Host-local paths rewritten through `/api/file`) rendered at full natural width inside the transcript. Product galleries such as `dewu_sourcing_run` `job_output` pasted many large main images into the reply and crowded the viewport.

## Decision

`MarkdownText` shows every allowed image as a bounded thumbnail (long edge capped at 160px) and opens the shared `ImageLightbox` on click with the same source URL. `MarkdownLabels.image` carries the open tooltip/aria and lightbox strings from each owner's locale seat. Images nested inside a markdown link stay plain `<img>` elements so the surrounding anchor is the only hit target.

Remote allowlisting, local-path vocabulary, and failure fallbacks stay with [remote Web Markdown images](../../archived/feature/2026-07-30-web-remote-markdown-images.md) and [session prose local media](../../archived/feature/2026-09-07-session-prose-local-media-display.md); this note owns only thumbnail sizing and the preview.

## Alternatives considered

**Change only `tool-dewu-sourcing` output.** A tool-specific card would fix one gallery while every other markdown image path (diagrams, document preview, tool cards) stayed full-bleed.

**Generate separate thumbnail files on disk.** Extra I/O and report-tree files; CSS `object-fit` plus the existing image URL already gives a readable tile and a sharp lightbox.

**Reuse message-attachment `MessageImage` tiles.** Those require durable attachment refs and an async loader; markdown destinations are synchronous URLs.

## Consequences

Sourcing galleries and other prose images stay compact in chat; clicking a thumbnail shows the original. Linked badge images keep navigating the parent URL without a nested button. DOM parity fixtures for free-standing images wrap the `<img>` in the thumbnail button.
