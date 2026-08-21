# @deepseek-ai/dsh-tool-__PKG__

English | [中文](README.zh.md)

<One-sentence summary of the model-facing `__TOOL__` tool. A tool that calls an external service states that the vendor call lives directly inside this package's `execute()` (a standalone single-purpose tool plugin, no capability seam) and names the endpoint style, following the shape of [tool-image-to-prompt](../../media/tool-image-to-prompt/README.md).>

## Tool

| Tool | Args | Behavior |
|---|---|---|
| `__TOOL__` | <args and their required/optional status and meaning> | <what the tool does with the args and returns> |

## Config

<When `Config` is empty: "`__TOOL__` takes no configuration." Otherwise give a key/default/meaning table for each `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs`-style field.>

## Model Experience

### Tool schema

#### What the model sees

Add the generated [`__TOOL__` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-__PKG__) link and state any deltas absent there.

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Name the package-owned changes (for example a config-driven `timeoutMs` or plugin lifecycle) that can invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

<Describe the successful return value's `render` projection, the failure modes that produce an `Error:` and `isError`, and whether an abort is rethrown unchanged so cancellation is not rewritten as a vendor failure.>

#### Token effect

Only the retained result or error adds tokens; resent until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **<consumer-visible gap>** — <the exact missing operation or case, its consequence, and any maintainer constraint>.