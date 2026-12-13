---
kind: package-reference
---

# `@deepseek-ai/dsh-client-ui-media-library`

Web UI and optional Client Cordis service (`ctx.mediaLibrary`) for the unified media library.

## Surfaces

- **Left sidebar panel** (`sidebar.panellist`, `id: 'media-library'`, `order: -10`): opens the full-page media library manager (`MediaLibraryPage`).
- **Right sidebar tab** (`sidebarRightTabs`, `kind: 'media-library'`): compact dockable picker and drag source alongside active conversations.
- **Modal asset picker** (`shell.overlay`): reusable picker opened via `ctx.mediaLibrary.openPicker(...)` or the composer `+` menu.
- **App-wide toast** (`shell.overlay`): transient feedback for uploads, deduplication hits, favorites, and removals.

## Model Experience

This client package adds no model-facing tools or implicit prompt content.

## Video previews

On supported hover pointers, video cards pause and reset playback when the pointer leaves. Unmounting an idle card does not seek its video.

## Known Limitations and Deferred Work

- Dragging workspace files from `ui-sidebar-files` is deferred to Phase 2.
