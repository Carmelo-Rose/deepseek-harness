---
description: "Auto model routing for the main Agent LLM over a replaceable ModelRouter seam, with a LiteLLM Auto Routing adapter for enterprise deployments."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-model-router

English | [中文](README.zh.md)

## Summary

`dsh-agent-model-router` picks the model for the main Agent LLM at the start of each user turn, so end users never choose one. It owns a replaceable `ModelRouter` seam (`ctx.modelRouter`); decisions stay in `ModelSelection` terms, ride the existing session model-selection machinery, and run no requests here. The shipped adapter is LiteLLM Auto Routing via virtual-model passthrough: the proxy classifies each request into a tier, while this package proves reachability per turn and falls back to the deployment default model when the proxy is down. A user-issued selection outranks the router for the session's whole life.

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

Enable this package in deployments where end users should not see a model. The shipped Web bundle resolves the row disabled; the enterprise overlay enables it with its router configuration and disables the `ui-model-selection` client row, so the composer model seat and the `/model` popup never mount. A complete example lives at `apps/cli/config/examples/enterprise-auto-routing/cordis.yml`.

### Configure the router

```yaml
- name: '@deepseek-ai/dsh-agent-model-router'
  config:
    enabled: true
    provider: litellm
    model: smart-router
    baseUrl: http://litellm:4000
    apiKeyEnv: LITELLM_API_KEY
    timeoutMs: 3000
    failureCooldownMs: 60000
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Register the `modelRouter` service at all |
| `provider` | required | Registered provider route whose adapter serves the LiteLLM proxy |
| `model` | required | LiteLLM virtual model id (the proxy's auto-router model name) |
| `baseUrl` | required | LiteLLM proxy root URL without a trailing slash |
| `apiKeyEnv` | `LITELLM_API_KEY` | Environment variable holding the proxy API key |
| `timeoutMs` | `3000` | Per-route preflight timeout in milliseconds |
| `failureCooldownMs` | `60000` | Skip the router for this long after one route failure |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-agent-model-router) is the exhaustive source for every accepted field. `provider` must name a route an adapter serves — declare the proxy as an `llm-pi-ai` provider in the deployment's settings, and declare `defaultInput: [text, image]` on that route when its tiers accept images, because a route the installed catalog does not ship defaults to text-only input and image prompts would be refused.

### What the consumer does with a decision

The session controller routes once per new user turn, before the turn's first prompt assembly: a steer joining the running turn never re-routes, and the tool loop inside a turn never consults the router. A successful decision becomes the session's next model selection; a failed or unusable route (unreachable proxy, non-2xx, virtual model missing from the model list, no adapter for the provider) falls back to `ctx.agentDefaultModel.currentSelection()` and logs the fallback, so a down router never blocks the prompt. A user-issued selection — pending or already consumed — outranks the router for the session's whole life.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains how the service realizes the behavior above; the observable contract is covered in [Use this package](#use-this-package).

### Design concept

The package is one capability seam: the `ModelRouter` interface (Service Definition), the LiteLLM adapter (Service Provider), and the session controller (Consumer). The gate plugin resolves the config, refuses an enabled entry with an empty `provider`/`model`/`baseUrl` at load, and registers the service only when enabled — every deployment that does not opt in keeps `ctx.modelRouter` absent and its current model resolution unchanged. The adapter holds no request execution: `route()` answers with the configured provider/virtual-model route after one `GET {baseUrl}/v1/models` preflight that proves the proxy is reachable and lists the virtual model; any failure records a cooldown deadline and rethrows, so later routes fail fast inside the cooldown window instead of waiting out the timeout each turn.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Gate plugin, `ModelRouter` interface, request/decision types, config schema |
| [`src/litellm.ts`](src/litellm.ts) | LiteLLM adapter: virtual-model decision, preflight, failure cooldown |

### Behavior notes

LiteLLM's auto router is a virtual model (for example `smart-router` backed by `auto_router/complexity_router`) that classifies every chat-completions request inside the proxy, so the adapter's decision is the stable provider/virtual-model route and the tier choice stays opaque to the harness. The routing request carries the new turn's prompt text and attachment facts; the current adapter ignores them, and they stay available for a future router that classifies in-harness. The consumer logs one structured line per turn (`router`, `provider`, `model`, optional `tier`/`reason`, `latency`, `fallback`), never shown to end users.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The package-level contract is enough for most consumers; read these when you need the surrounding domain.

- [agent package](../agent/README.md) — the `ModelSelection` type and the prompt-assembly snapshot that applies a decision.
- [agent-default-model package](../agent-default-model/README.md) — the deployment default model a failed route falls back to.
- [Session controller](../../api/session-controller/README.md) — the prompt boundary that routes each new user turn.
- [Core group map](../README.md) — how the core packages compose.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `ModelSelection` the consumer installs; request assembly and the provider adapters own the model-visible request.

#### KV Cache effect

Every step of one user turn uses the same provider/virtual-model route, so the harness-side route never splits a turn's prefix. The tier choice happens per request inside LiteLLM; see the limitations below for its cache effects.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the service's scope. They are current package constraints, not a task backlog.

- **The tier choice is opaque** — LiteLLM classifies each chat-completions request internally, so session logs record only the virtual route and per-tier cost data lives in the proxy's own logs.
- **Intra-turn tier moves belong to the proxy** — two requests of one turn can land on different tiers when LiteLLM's classifier changes its mind; `session_affinity` pins a whole session, which defeats per-turn routing.
- **A manual selection is permanent for its session** — once a session log carries a `model/selection` event, the router never runs for that session again; there is no per-session opt-back-in.
- **Routing decisions are logs, not durable events** — observability is the structured logger line; no session event records why a turn took its route.
- No runtime invariant companion is published because LiteLLM owns tier classification and this package owns only its configured route and process-local cooldown; it has no independently observed relationship whose drift a companion could detect.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

LiteLLM Auto Routing shipped in beta (v1.94.x, July 2026) and its config keys may change; this adapter depends only on the stable `/v1/chat/completions` call and the `/v1/models` listing, so proxy-side tier configuration is the deployment's risk. A future in-harness router (a classifier returning a concrete model) needs no consumer change: decisions already flow through `ModelSelection`, and the existing model-switch notice starts firing once consecutive turns resolve to different routes.

</details>
