---
description: "Synchronize Grsai image-model maintenance announcements on a daily schedule, show them in Image2, and reject new generation for announced maintenance routes."
kind: "package-reference"
---

# @deepseek-ai/dsh-grsai-model-status

English | [中文](README.zh.md)

## Summary

Show tenants Grsai's published image-model maintenance before they generate. The monitor reads the anonymous dashboard catalog at startup and at configured local times, retrying failed reads, without generating billable images. Image2 marks announced maintenance beside the selected vendor route's model name. Fresh maintenance announcements block new generation; failed or expired observations become unknown and allow requests.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount beside `image-generation`; set `generationBaseUrl` to that kernel's exact configured base URL. The [shipped Web and Desktop profiles](../../../docs/user/grsai-model-status.md) enable monitoring when `MONO_IMAGE_BASE_URL` is configured, with daily checks at 09:00, 13:00, and 16:00 in `Asia/Shanghai`, matching a service machine using China Standard Time.

| Field | Default | Meaning |
|---|---|---|
| `generationBaseUrl` | required | Only new generation on this vendor URL may be blocked. |
| `catalogUrl` | `https://eb.grsaiapi.com/client/serverGrsai/getModelListV2` | Anonymous POST endpoint used by the vendor model dashboard. |
| `sourceUrl` | `https://grsai.ai/zh/dashboard/models` | Public reference page carried in the observation. |
| `timeZone` | Host timezone | IANA timezone for daily checks. |
| `dailyTimes` | `09:00`, `13:00`, `16:00` | Nonempty local HH:mm times; duplicates collapse. |
| `timeoutMs` | `15000` | Deadline for one catalog request, including body reading. |
| `staleAfterMs` | `86400000` | Age at which a successful observation becomes unknown. |
| `retryDelayMs` | `60000` | Wait between a failed check and its retry. |
| `maxRetries` | `5` | Retries after a failed check before waiting for the next daily time; `0` disables them. |

`snapshot()` reads without contacting the vendor. `GrsaiModelStatusSnapshot` and `GrsaiModelStatus`, exported from `./types`, describe image-model announcements, the last successful check, its freshness, and the next scheduled check. `available` means the vendor has not marked maintenance; it does not assert that a generation probe succeeded. Missing image models are unknown.

The Image2 model picker marks fresh maintenance beside the model name with a wrench emoji and disables that route. Normal models show only their names; vendor explanations, check timestamps, and announcement links remain outside the picker. Host admission also rejects direct tool calls, retries, and new jobs using those routes. Already-submitted task recovery does not pass through admission. Failed checks retain the previous successful timestamp but mark the observation unknown; no stale announcement blocks generation.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The catalog decoder validates `code`, `data.list`, model names, `closeModel`, and `maintenance`. It accepts the same boolean, numeric, and string closed markers as the vendor dashboard, rejects duplicate image names and missing status fields, and excludes text and video models. Checks never overlap. A single timer targets the next local check; a late wake checks once and schedules the next future time rather than replaying every missed occurrence. After a failure the timer targets a retry instead, unless the budget is spent or the daily time comes first. Waiting for a daily time restores the budget, and startup does not wait for retries. Clock rollback keeps the existing target. Unloading cancels the timer, aborts and drains the request, and removes admission.

</details>

<a id="model-experience"></a>
## Model Experience

### Generation admission

#### What the model sees

The consuming `generate_image` tool reports a rejected model's maintenance explanation. The monitor registers no prompt or schema; its catalog observation stays outside Session context.

#### Token effect

Only a consuming tool's retained maintenance error adds tokens; scheduled checks issue no model requests.

#### KV Cache effect

The monitor changes no request prefix. A rejected generation contributes only its consuming tool's retained error result.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The Host must remain running to check on time. Startup synchronizes immediately; observations are not persisted across restarts.
- The catalog endpoint belongs to the vendor dashboard rather than a documented status API. Response changes mark status unknown until the decoder is updated.
- Three daily checks can miss an announcement between checks. The monitor does not infer maintenance from generation errors, inspect account balance, or run paid probes.

<a id="dev-note"></a>
### Dev Note

None.
