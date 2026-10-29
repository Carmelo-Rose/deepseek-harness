# Agent Note: Deployment-managed model routing across DSH model consumers

Status: implemented

English | [中文](2026-10-29-deployment-managed-model-routing.zh.md)

## Problem

Product deployments route part of their model work through a gateway that fronts Qianwen endpoints. The operator must change which model serves a feature without editing every tenant's `cordis.yml` or user settings and without restarting a running Host, and independent features must switch separately: the conversation model, image and video reverse prompting, the Dewu judge, compliance vision, and product-angle classification. Switching must stay reconstructable: a Session records which model produced each turn, and a resumed compliance report continues only under the model that produced it. The gateway key must not enter settings or the credential store, and a broken policy must not silently downgrade a tenant to a model the deployment did not choose.

## Decision

- **One policy file, one slot per consumer.** `DSH_MODEL_ROUTING_FILE` names a JSON file `{ "version": 1, "routes": { "<slot>": { "provider": "qianwen", "model": "..." } | null } }`. `@deepseek-ai/dsh-util-values/managed-model-routing` is the only reader and names the slots `conversation`, `imageToPrompt`, `videoToPrompt`, `dewuJudge`, `complianceVision`, and `productAngle`. An unset variable leaves the caller's configuration untouched; a `null` slot keeps that feature's configured route; an unreadable file, invalid JSON, an absent slot, or an invalid route throws.
- **A separate gateway key.** `DSH_QIANWEN_KEY_FILE` names a file whose trimmed contents are the Qianwen API key. It is read at call time and never included in an error message. Managed routes always use `QIANWEN_BASE_URL`, the Qianwen OpenAI-compatible endpoint.
- **Conversation switches at the turn boundary.** `agent/turn-starting` is a live event dispatched synchronously after `turn/start` and before the first step is claimed. The session controller samples the `conversation` route there, selects provider `baoluo-qianwen` with the policy model, and records the change as a durable `model/selection`; a null route restores `agentDefaultModel.currentSelection()` only while the current provider is that managed route. An in-flight turn keeps the model it started with.
- **A managed LLM entry.** A second `@deepseek-ai/dsh-llm-pi-ai` instance whose entry id is `llm-pi-ai-qianwen` serves `baoluo-qianwen`. That entry skips settings configuration, sign-in flows, model discovery, and the settings-driven directory; for `apiKeyEnv: DSH_QIANWEN_MANAGED_KEY` it reads the key file instead of the credential store.
- **Media consumers read their own slot.** `image_to_prompt` resolves `imageToPrompt` per invocation; the video analysis service resolves `videoToPrompt` per analysis and leaves the hat-reference plan on its configured endpoint; `dewu_sourcing_run` fixes `dewuJudge` when the job starts; product-compliance fixes `complianceVision` when a report starts, records `qianwen/<model>` as the report model, and requires the same identity to resume; product-pipeline resolves `productAngle` for angle classification only, leaving the whole-product and detail classifiers on their configuration. Managed requests disable Qianwen thinking with `enable_thinking: false`; compliance reconstructs that field from the stored audit input, and an explicit `thinking` field in an older record takes precedence.

## Alternatives considered

- **Read the policy inside every plugin.** Rejected: the file format, slot names, key file, and failure rules would be re-implemented per package. One shared subpath keeps the vocabulary and the failure behavior identical.
- **Dispatch `agent/turn-starting` as a serial event.** Rejected: awaiting the listener defers the turn's synchronous claim by a microtask, which changes the wake, steering, and cancellation semantics the loop documents and tests. Model selection is synchronous, so the event is a synchronous emit.
- **Route inside `agent/pre-step`.** Rejected: it runs per step, so a long turn could change models mid-turn and record repeated `model/selection` events. The policy belongs to the turn boundary.
- **Write the selection into `cordis.yml` or user settings at runtime.** Rejected: the policy is deployment-owned rather than a user preference; rewriting configuration needs a restart and mixes operator state into per-user state.
- **Fall back to the configured model when the policy is unreadable.** Rejected: a silent downgrade bills and reports work on a model the deployment did not choose. The failure surfaces on the turn or request instead.

## Consequences

- Policy changes apply at the next turn start (conversation) or the next invocation or job (media); already-running work keeps its model.
- The managed conversation provider name `baoluo-qianwen` is fixed in the controller; a deployment that names the managed entry differently must change code.
- The video slot infers audio support from the model id `qwen3.8-omni-flash`; a different naming convention needs a policy field.
- `agent/turn-starting` listeners cannot await. Asynchronous policy resolution must finish before the event or run elsewhere.
- Product-compliance report identity and the Qianwen thinking field are coupled to the managed route, so resuming a report after a policy change is refused until the policy is restored.
