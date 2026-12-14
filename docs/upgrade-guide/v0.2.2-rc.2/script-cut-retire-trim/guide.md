---
kind: upgrade-guide
description: "script_cut no longer starts spoken-pause trim. Pick mode and existing trim results stay."
---

# Retire spoken-pause trim

English | [中文](guide.zh.md)

## Change

`script_cut` rejects new spoken-pause work. `create` with `mode=trim` and `action=trim` return an error and do not start a task. The composer no longer shows the trim chip. Pick mode is unchanged. Existing trim tasks still open through `view`, and their result cards still render.

## Migration

1. Stop sending `mode=trim` or `action=trim`. Start a script-action cut from chat with one video and a full script.
2. Read an existing trim task with `view`. Do not send a new `trim`, `keep`, or `drop` call.
