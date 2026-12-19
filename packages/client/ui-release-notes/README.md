---
description: "Confirmed release notes: a first-open dialog for the latest version and a General settings changelog."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-release-notes

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-release-notes` shows confirmed release notes that ship with the client. A new confirmed version opens once per browser and gateway account as a text dialog or Web presentation. Closing it records the version id in localStorage. The changelog row in General settings opens every confirmed version, including on builds that omit the current version row. The version id is the date written in the notes file. No runtime invariant companion is published.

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

For a Web demo, set `releaseMediaDir` on the Web bundle's `web-runtime` row to an absolute directory outside the build. Put approved files under `<date>/<feature>/` there. In [release-demos.ts](src/notes/release-demos.ts), add the matching date to the array before building the client. For example, a publisher with a confirmed note on the illustrated date could use this entry.

```ts ignore-check
releaseDemos([{
  date: '2026-12-14', mode: 'card',
  pages: [{
    id: 'product-set', video: 'demo.mp4', poster: 'cover.webp',
    title: { zh: '商品套图', en: 'Product images' },
    summary: { zh: '选择模板并预览效果', en: 'Choose a template and preview the result.' },
    action: { kind: 'open' },
  }],
}])
```

Use `dialog` for a centered presentation. Order pages by priority. Use MP4, WebM or a looping GIF with a PNG, JPEG or WebP poster. Pausing a GIF shows its poster. Omit unready pages. Without a matching presentation, the original text dialog remains. Desktop keeps its text interface. Closing a presentation acknowledges the whole date. General settings replays it without changing that record.

Omit `action` to hide the button. Product images supports `open`, `template` with a `templateId`, and `example` with a `templateId`, an `imageUrl` filename in the same directory and a string-valued `parameters` object. Examples create a separate draft and never submit it. See [the product entry](../../media/ui-product-pipeline/README.md) for template requirements.

Page ids for demonstrations shown to every account are listed in `src/client/audience.ts`. Other demonstrations require their mapped feature grant. Generated pages without a mapping or a product experience action stay hidden. When bundled demonstrations require grants, the plugin requests `__gw/release-features` from the same origin using the browser session. Missing or unavailable grants hide the corresponding cards. This controls presentation only and does not protect static media URLs. Disable the plugin to stop the request.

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
