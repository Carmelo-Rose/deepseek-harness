---
description: "Small sidebar-foot entry that submits a title, a description, and an optional screenshot when the host route is configured."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-feature-request

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-feature-request` puts a small Request entry at the bottom of the left sidebar. The form asks for a title, a description, and an optional screenshot. It stays unmounted until its [host route](../../host/feature-request/README.md) reports that a token is configured. Success replaces the form with one sentence and does not show an issue link or number.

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

Mount this Client plugin in a Web composition beside [`dsh-host-feature-request`](../../host/feature-request/README.md).

### When to choose it

Choose it when signed-in members should see the request entry. Leave it out when the deployment does not collect requests: with the host route unconfigured, the entry renders nothing.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-client-ui-feature-request'
```

This package declares no configuration fields. The host package owns the repository, the token variable, the label, and whether the entry is enabled.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser entry registers one localized component on `sidebar.footer.action` at order 100, so it sits with the other foot actions and above Settings. On mount it fetches `api/feature-request`. Any answer other than `{ available: true }`, including a missing route, leaves the entry unmounted. The wide column shows an icon and the label. The rail shows the icon and a tooltip. The dialog keeps the filled title, description, and file when filing fails, and replaces them with one sentence when filing succeeds.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [dsh-host-feature-request](../../host/feature-request/README.md) — the route that files the issue and decides whether this entry renders.
- [ui-sidebar](../ui-sidebar/README.md) — owner of the `sidebar.footer.action` seat.
- [Client package map](../README.md) — the browser half this package belongs to.

-----

<a id="model-experience"></a>
## Model Experience

### Request entry

#### What the model sees

Nothing. `GET api/feature-request`, `POST api/feature-request`, and `GET /__gw/whoami` stay in the browser, and no Session event carries the form.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None. UI composition does not change request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Hidden until configured.** The entry mounts only after `GET api/feature-request` answers `{ available: true }`.
- **Success is one sentence.** The form shows that sentence and does not show an issue link or number.
- **Screenshots are three image types.** The file control accepts png, jpeg, and webp. The host route owns the size check and the upload.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
