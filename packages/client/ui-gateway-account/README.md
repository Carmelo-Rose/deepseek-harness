---
description: "Gateway account launcher in the sidebar's Settings seat: the signed-in person as an initial avatar, the Settings opener, the admin console link for administrators, and sign out."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-gateway-account

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-gateway-account` shows the gateway account in the sidebar's Settings seat. It reads `GET /__gw/whoami`, whose `role` is the effective business role, and offers Settings, the management link when `console` is true, and sign out. The standalone Baoluo deployment mounts it through its tenant overlay. The management link opens Console in a new tab, whose independent administrator accounts govern operations access. Without a gateway response, the ordinary Settings trigger remains available. No runtime invariant companion is published.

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

The Client entry injects one localized component into `settings.launcher`, the seat the Settings shell declares. Occupying it replaces the shell's own Settings trigger, so the foot carries a single entry. The registration sits at priority -10, which shadows the priority-less occupant `ui-settings-account` registers in the same cell; a tenant therefore keeps one launcher, and every composition without this package keeps the built-in one. The component fetches `/__gw/whoami` once on mount; the gateway answers `{ name, displayName, console }` from its user table and role configuration on every request, so a role change shows on the next page load, and a backend without the gateway has no such route, leaving the component on the plain Settings button. The trigger shows the person's initial on a hue derived from their login name, plus the name and an admin marker in the wide column; the 56px rail keeps the avatar alone. The menu is the shared `Menu` primitive in portal mode, opening upward, holding Settings, the console row that navigates to `/__gw/admin`, and sign out, which submits a top-level POST form to `/__gw/logout`, the gateway's POST-only route.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-settings](../ui-settings/README.md) — owner of the `settings.launcher` seat contract.
- [ui-settings-general](../ui-settings-general/README.md) — the shell that renders the seat and its Settings fallback.
- [LAN managed workspaces](../../../docs/lan-managed-workspaces.md) — tenant composition and gateway account routes.

-----

<a id="model-experience"></a>
## Model Experience

### Account launcher

#### What the model sees

Nothing. `GET /__gw/whoami` and the `POST /__gw/logout` form stay in the browser, and no Session event carries the account.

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
