# experimental/ — private experimental packages

English | [中文](README.zh.md)

This group contains prototypes and internal-only Cordis plugins that use the repository's real runtime without joining an official release. Its packages are private, carry no stability or support promise, and retain the same engineering, security, documentation, lifecycle, testing, and snapshot requirements as release packages.

| Package | Role | ctx key |
|---|---|---|
| `agent-team/` | Implicit-root Agent Teams roster, durable peer mailbox, shared task DAG, and runtime coordination | `ctx.agentTeams` |
| `product-pipeline/` | Host kernel for product-set cutout, WhiteField main/SKU, paid detail slots, layouts, and publish | `ctx.productPipeline` |
| `tool-product-pipeline/` | Model-facing `product_set` tool over `ctx.productPipeline` | — |
| `tool-agent-team/` | Scoped model-facing Agent Teams tools and collaboration guidance | — |
| `ui-product-pipeline/` | Web chip that picks a network-drive folder and submits a product-set user message | — |

The [subtree rules](AGENTS.md) define dependency isolation, release exclusion, and promotion.
