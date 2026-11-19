---
description: "Enable structured job rubrics, evidence-verified resume matching, leaderboard cards, and Excel exports with one optional bundle."
kind: "package-bundle"
---

# @deepseek-ai/dsh-recruitment-bundle

English | [中文](README.zh.md)

## Summary

Screen multi-format resumes against structured job rubrics with one toggleable official experimental bundle. Shipped profiles leave Recruitment matching disabled; enabling it on the Web or Desktop Plugins page mounts the Host domain service, three orthogonal model tools, and the composer chip plus candidate leaderboard cards.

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

Open Plugins → More → Experimental plugins and enable Recruitment matching. Enabling pins the bundle to the main Plugins list; disabling returns it to the secondary page and withdraws its tools and UI slots. While enabled, its detail page lists three addressable rows:

| Row | Package | Contributes |
|---|---|---|
| Recruitment matching service | [`recruitment`](../recruitment/README.md) | `ctx.recruitment` domain storage, resume intake, quote verification, scoring, and `.xlsx` export |
| Recruitment matching tools | [`tool-recruitment`](../tool-recruitment/README.md) | `recruitment_job`, `recruitment_match`, and `recruitment_report` on `ctx.tools` |
| Recruitment matching interface | [`ui-recruitment`](../ui-recruitment/README.md) | Composer mode chip and interactive candidate leaderboard cards |

Override concurrency, score thresholds, or dedicated scoring models with [`apps/cli/config/examples/recruitment.cordis.yml`](../../../apps/cli/config/examples/recruitment.cordis.yml) or a profile `cordis.patch.yml` targeting `id: recruitment` and `id: tool-recruitment`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

`cordis.patch.yml` inserts `recruitment`, `tool-recruitment`, and `ui-recruitment` with stable row ids so the plugin manager can switch the whole bundle or individual rows and deployment overlays can patch row configuration without duplicating package names. `src/index.ts` exports nothing.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[Recruitment service](../recruitment/README.md) · [Recruitment tools](../tool-recruitment/README.md) · [Recruitment UI](../ui-recruitment/README.md) · [Plugin manager page](../../client/ui-plugin-manager/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `recruitment_job`, `recruitment_match`, and `recruitment_report` plus the auxiliary scoring requests documented by the row packages.

#### KV Cache effect

Enabling the bundle registers the three tool schemas in the global tool layer, changing the tool declaration prefix from the next request while keeping schemas stable thereafter; see [`tool-recruitment`](../tool-recruitment/README.md#model-experience).

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Switching off the `recruitment` service row also pauses `tool-recruitment`, which injects `ctx.recruitment`.
- Format, sandbox, and card-row constraints belong to the member packages: [service limitations](../recruitment/README.md#known-limitations-and-deferred-work), [tool limitations](../tool-recruitment/README.md#known-limitations-and-deferred-work), and [UI limitations](../ui-recruitment/README.md#known-limitations-and-deferred-work).

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
