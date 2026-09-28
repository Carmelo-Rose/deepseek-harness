---
description: "LAN gateway account entry at the sidebar foot: shows who is signed in, links administrators to the gateway console, and signs out."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-gateway-account

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-gateway-account` puts the LAN gateway's account controls into the sidebar foot, directly above Settings, instead of the floating buttons the gateway proxy used to inject into every page. It reads `GET /__gw/whoami` and renders one row with the person's name; the row opens a menu with the admin console link (administrators only) and sign out. It is meant for gateway tenants only — `gateway/tenant.cordis.patch.yml` mounts it. A backend reached without the gateway has no `/__gw/whoami`, so the row renders nothing. No runtime invariant companion is published.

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

Mount this Client plugin in a Web composition served through the LAN gateway.

### When to choose it

Choose it for gateway tenants. Leave it out of single-user Web compositions: there is no gateway account to show.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-client-ui-gateway-account'
```

This package declares no configuration fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Client entry registers one localized component in `sidebar.footer.action` with a high order, so it is the last footer action and sits directly above Settings. The component fetches `/__gw/whoami` once on mount; the gateway answers `{ name, displayName, console }` from its user table and role configuration on every request, so a role change shows on the next page load. The trigger reuses the Settings trigger geometry in both the wide column and the 56px rail. The menu is the shared `Menu` primitive in portal mode, opening upward. The console row navigates to `/__gw/admin`; sign out submits a top-level POST form to `/__gw/logout`, the gateway's POST-only route.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-sidebar](../ui-sidebar/README.md) — owner of the `sidebar.footer.action` seat.
- [LAN gateway routes](../../../gateway/src/server.ts) — `/__gw/whoami`, the console, and sign-in.

-----

<a id="model-experience"></a>
## Model Experience

### Account row

#### What the model sees

Nothing. The row changes browser chrome only.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None; UI composition does not change request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No account settings** — password changes and login links stay in the admin console.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
