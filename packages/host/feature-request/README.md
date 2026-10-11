---
description: "Host route that files a GitHub issue from the sidebar request form when a deployment enables it and sets a token in the environment."
kind: "package-reference"
---

# @deepseek-ai/dsh-host-feature-request

English | [中文](README.zh.md)

## Summary

`dsh-host-feature-request` files a GitHub issue from the sidebar request form once a deployment turns the route on and sets a token. The entry stays hidden until both are present. Mount it with its [browser companion](../../client/ui-feature-request/README.md). A successful submit answers `{ ok: true }` only. The token is the value of an environment variable named by configuration, and that value stays out of the repository.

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

Mount this plugin in a Web composition that already carries `webServer` and `connection`, beside [`dsh-client-ui-feature-request`](../../client/ui-feature-request/README.md).

### When to choose it

Choose it when signed-in members should send a short request that becomes a GitHub issue. Leave it out of a composition that does not collect requests.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-host-feature-request'
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    tokenEnv: DSH_FEATURE_REQUEST_GITHUB_TOKEN
    label: 用户需求
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | When false, the route reports the entry hidden and refuses submission. |
| `repository` | `Carmelo-Rose/deepseek-harness` | `owner/repo` that receives the issue. |
| `tokenEnv` | `DSH_FEATURE_REQUEST_GITHUB_TOKEN` | Name of the environment variable whose value is the GitHub token. |
| `label` | `用户需求` | Label applied to each issue. The route creates it on the repository when it is missing. |

Set `enabled` to true and export the variable named by `tokenEnv` before the entry appears. The shipped Web patch leaves `enabled` false. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-host-feature-request) is the exhaustive source for every accepted field.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`GET` and `POST /api/feature-request` share one exact route. The connection fence runs before any other work and answers 401 or 403 with an empty body. `GET` answers `{ available: true }` only when `enabled` is true and the named variable holds a non-empty token. `POST` checks a JSON body, keeps the title to one line, and accepts an optional png, jpeg, or webp screenshot after its magic bytes match. A screenshot is uploaded to `uploads.github.com` before the issue is created; a failed upload does not create the issue. The issue is created on `api.github.com` with the configured label. A 422 that names the `labels` field creates that label and retries the issue once. The operator log records the issue number. The HTTP success body is `{ ok: true }`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [dsh-client-ui-feature-request](../../client/ui-feature-request/README.md) — the sidebar entry that calls this route.
- [dsh-host-webserver](../webserver/README.md) — the route registry that carries the endpoint.
- [ui-sidebar](../../client/ui-sidebar/README.md) — the foot seat the browser entry occupies.
- [Host package map](../README.md) — the GUI-host family this package belongs to.

-----

<a id="model-experience"></a>
## Model Experience

### Request route

#### What the model sees

Nothing. `GET /api/feature-request` and `POST /api/feature-request` stay in the browser, and no Session event carries the request.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None. UI composition does not change request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **github.com only.** The route calls `api.github.com` and `uploads.github.com`. GitHub Enterprise Server is not addressed.
- **A screenshot needs repository write.** Text-only filing needs Issues write. Uploading a screenshot uses the user-attachments API, which requires write access to the repository. A failed upload does not create the issue.
- **The submitter name comes from the browser.** After the connection fence accepts the browser, the route records the name the page read from `GET /__gw/whoami`. The host process does not receive a separate trusted member header.
- **Success hides the issue.** The HTTP body is `{ ok: true }`. The operator log records the issue number.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
