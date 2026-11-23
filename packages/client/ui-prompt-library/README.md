---
description: "Built-in chat prompts for the Web composer: a slash-menu group and four welcome cards on a blank session."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-prompt-library

English | [中文](README.zh.md)

## Summary

The prompt library inserts a built-in prompt into the unsent composer draft. A blank session shows four cards under the composer, one from each category, chosen from the session id. Typing `/` lists the same catalog in category sections. Picking a row, or typing its exact token and pressing space, replaces the slash token with the prompt and selects the first `[...]` placeholder. A card click replaces the whole draft the same way. Cards hide once the draft is non-empty, and they leave with the blank-session hero after the user sends.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in the Web profile beside `ui-conversation` and `ui-input-trigger`. The shipped Web profile already does. The catalog is Chinese product copy in four categories: writing, store operations, data analysis, and general.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The catalog lives in `src/builtins.ts`. The slash source name is `prompts`, ordered just after commands. Welcome cards fill the list slot `conversation.hero.suggestions`, which the conversation body renders only during the blank-session hero and only when a session exists. Both paths call the composer: a slash pick returns inserted text plus a selection inside that text, and a card calls `setDraft` then `selectSpan`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages own the composer slot and the slash menu this plugin fills.

- [ui-conversation](../ui-conversation/README.md) — declares `conversation.hero.suggestions` and owns the composer.
- [ui-input-trigger](../ui-input-trigger/README.md) — the slash menu this source joins.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the composer draft the user later sends as an ordinary message.

#### KV Cache effect

None until the user sends. A sent prompt is ordinary user-message tokens; browsing the menu or the cards adds none.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Chinese catalog** — prompt titles and bodies stay Chinese. Localized chrome names the categories only.
- **No saved prompts** — the menu and cards show the built-in catalog. A user cannot store, rename, or delete a personal prompt here.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
