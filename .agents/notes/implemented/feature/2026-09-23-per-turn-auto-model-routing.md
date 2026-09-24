# Agent Note: Auto routing selects one model route per user turn

Status: implemented

English | [中文](2026-09-23-per-turn-auto-model-routing.zh.md)

## Problem

Enterprise deployments can hide model selection from end users and route each new user turn through a deployment-owned policy. The Session log records the effective route in `request/header`, but a `model/selection` event means a user deliberately chose a model; treating an automatic choice as that event would erase the distinction needed to keep routing active.

## Decision

**An optional `ModelRouter` resolves the next request route without writing a manual-selection event.** The session controller calls it once for each new user turn, before prompt assembly. A steer that joins an open turn does not call it, and all steps within a turn keep the same harness-selected provider/model route.

The consumer applies a successful decision to the in-memory next-request selection. The ordinary `request/header` records the route used by the model. The model-selection projection sets `manual` after any `model/selection` event and never clears it, so manual selection remains authoritative for that Session even after its pending choice is consumed. Its persisted cache version advances when the state adds `manual`; old checkpoints are discarded and folded again from the Session log.

The LiteLLM adapter routes through its configured virtual model after `/v1/models` confirms that model is available. The proxy chooses a tier per request. A failed preflight or unusable provider route falls back to the deployment default and logs the failure; a process-local cooldown makes later route attempts fail fast after a preflight failure.

## Alternatives considered

**Record automatic choices as `model/selection`.** Rejected: the projection could no longer distinguish a user choice from routing output, so the first automatic choice would permanently disable later routing.

**Add a durable event for each routing decision.** Rejected: the model needs the effective provider/model, which `request/header` already records; route explanations are observability data and remain in logs.

**Route every model request independently in the harness.** Rejected: a turn could change provider/model between steps and repeat the proxy preflight. LiteLLM owns per-request tier classification behind one stable virtual model.

## Consequences

- A user-issued model selection remains in force for the Session's lifetime; there is no event that opts that Session back into automatic routing.
- Session history reconstructs the model route used but not why the router chose it; structured logs carry the router reason and tier when available.
- One turn keeps a stable provider/virtual-model route, while LiteLLM can choose different tiers for separate requests within that turn.
- Router failure does not block prompt admission; the deployment default handles that request.

## Testing

`packages/api/session-controller/tests/session-model-routing.host.spec.ts` covers route cadence, manual priority, fallback, and projection provenance. `apps/web/tests/shipped-composition.e2e.ts` enables the actual router plugin in the shipped Web composition, checks its loopback LiteLLM preflight, and verifies the first persisted `request/header` uses the routed model.
