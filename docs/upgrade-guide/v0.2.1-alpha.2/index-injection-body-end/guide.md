---
kind: upgrade-guide
description: "Index injection rows accept body-end, and parser-blocking bootstrap scripts use it."
---

# Index injections add body-end

English | [中文](guide.zh.md)

## Change

`IndexInjectionPlacement` was `'head' | 'body'`. It is now `'head' | 'body' | 'body-end'`. `head` and `body` still render where they did. `body-end` renders immediately before `</body>`, and the boot-readiness script follows the last body-end row. Shipped bootstrap combo scripts use `body-end` so the inline loading marker can paint before those downloads. An older page interpreter throws when it receives a `body-end` row.

## Migration

1. Upgrade the Host and the page together. Web, Desktop, and the worker preview in this repository already share that interpreter. An external switch on `IndexInjectionPlacement` needs a `body-end` arm. Keep existing `head` and `body` rows unchanged.

2. Confirm a rendered index has the loading marker before any `body-end` script, and `__DSH_BOOT_READY__` after the last one. `head` and `body` rows stay after the opening head and body tags.
