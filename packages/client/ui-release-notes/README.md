---
description: "Confirmed release notes: a first-open dialog for the latest version and a General settings changelog."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-release-notes

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-release-notes` shows confirmed release notes that ship with the client. The first time a browser and gateway account open a newer confirmed version, a dialog lists that version. Closing it records the version id in localStorage. General settings lists every confirmed version. The version id is the date written in the notes file. No runtime invariant companion is published.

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

The Web bundle mounts this plugin. A later release adds one confirmed entry whose id is the date written in that notes file, then ships a client build.

### When to choose it

Choose it for the Web workbench and any composition that inherits that bundle.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-client-ui-release-notes'
```

This package declares no configuration fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The notes file is `src/notes/release-notes.json`. Each version has an `id` of `YYYY-MM-DD`, `confirmed`, an optional `headline` with `zh` and optional `en`, and `features`, `improvements`, and `fixes` items with `zh` and optional `en`. Only `confirmed: true` entries display, newest id first. The startup dialog shows only the newest confirmed entry when its date is newer than the valid seen date. Closing it by the acknowledgement button, the close button, Escape, or the mask writes that id under `dsh.release-notes.seen.v1` for a page without a gateway account, or under that key plus the encoded `GET /__gw/whoami` login name; an older date cannot replace a newer seen date. A failed gateway lookup suppresses the automatic dialog without writing a browser-scope record, while the General row at order 101 still opens the full list. That list expands the newest confirmed version, shows its headline when the file has one, and tags each sentence as a new feature, improvement, or fix. Older versions stay collapsed, with a count of each non-empty group, until the row is opened. The list's acknowledgement button, close button, Escape, and mask dismiss it without writing a seen id, and only the list body scrolls. A missing English sentence falls back to Chinese.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-settings-general](../ui-settings-general/README.md) — General section that stacks this row after the current version.
- [ui-primitives](../ui-primitives/README.md) — modal used by the dialog.

-----

<a id="model-experience"></a>
## Model Experience

None, as release notes stay in the browser and register no model-facing content.

#### KV Cache effect

None; the plugin contributes no model request, tool, prompt, or Session event.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Browser storage** — the seen id is localStorage for one browser and one gateway login. Another browser, another account, or cleared storage shows the latest confirmed version again. Without a gateway account, one browser key is shared.
- **Bundled entries only** — the client shows confirmed entries in the notes file. It does not read a deploy directory date or generate notes from pull requests.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Add the next confirmed entry in the release pull request. Its id is the date written in the notes file. Ship a client build that contains the file. Once an entry ships in a client build, do not edit it again: add a later-dated entry for new changes.

</details>
