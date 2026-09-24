---
description: "面向企业部署的主 Agent LLM 自动模型路由：可替换的 ModelRouter seam 与 LiteLLM Auto Routing adapter。"
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-model-router

[English](README.md) | 中文

## 概述

`dsh-agent-model-router` 在每个用户 Turn 开始时为主 Agent LLM 选定模型，让最终用户不必挑选模型。它拥有一个可替换的 `ModelRouter` seam（`ctx.modelRouter`）；决策保持 `ModelSelection` 语义，复用现有 session 模型选择机制，本包自身不执行请求。随包发布的 adapter 是虚拟模型直通的 LiteLLM Auto Routing：代理把每个请求分类到 tier，本包逐 Turn 证明可达性，并在代理不可用时回退到部署默认模型。用户手动选择在 session 整个生命周期内优先于路由器。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在最终用户不应看到模型的部署中启用本包。随包发布的 Web bundle 以 disabled 状态解析该行；企业 overlay 用路由配置启用它并禁用 `ui-model-selection` client 行，使 Composer 模型座位与 `/model` 弹窗完全不挂载。完整示例见 `apps/cli/config/examples/enterprise-auto-routing/cordis.yml`。

### 配置路由器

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

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `false` | 是否注册 `modelRouter` 服务 |
| `provider` | 必填 | adapter 服务于 LiteLLM 代理的已注册 provider 路由 |
| `model` | 必填 | LiteLLM 虚拟模型 id（代理的 auto-router 模型名） |
| `baseUrl` | 必填 | LiteLLM 代理根 URL，不带尾部斜杠 |
| `apiKeyEnv` | `LITELLM_API_KEY` | 持有代理 API key 的环境变量 |
| `timeoutMs` | `3000` | 每次路由的 preflight 超时（毫秒） |
| `failureCooldownMs` | `60000` | 一次路由失败后跳过路由器的时长 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-agent-model-router)是所有可接受字段的详尽来源。`provider` 必须指向有 adapter 服务的路由 —— 在部署的 settings 里把代理声明为一个 `llm-pi-ai` provider，并在其 tier 接受图片输入时在该路由上声明 `defaultInput: [text, image]`，因为安装目录未覆盖的路由默认只有文本输入，图片 prompt 会被拒绝。

### 消费方如何使用决策

session controller 在每个新用户 Turn（首个 prompt assembly 之前）路由一次：加入运行中 Turn 的 steer 永不重路由，Turn 内的 tool 循环也永不咨询路由器。成功的决策成为 session 的下一个模型选择；失败或不可用的路由（代理不可达、非 2xx、模型列表缺失虚拟模型、provider 无 adapter）回退到 `ctx.agentDefaultModel.currentSelection()` 并记录 fallback 日志，因此路由器宕机绝不阻塞 prompt。用户手动选择 —— 无论待消费还是已消费 —— 在 session 整个生命周期内优先于路由器。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

本节解释上述行为的实现方式；可观察契约见[使用本包](#use-this-package)。

### 设计概念

本包是一个 capability seam：`ModelRouter` 接口（Service Definition）、LiteLLM adapter（Service Provider）与 session controller（Consumer）。gate 插件解析配置、在启用但 `provider`/`model`/`baseUrl` 为空时于加载期拒绝，并仅在启用时注册服务 —— 未选择的部署保持 `ctx.modelRouter` 缺席、模型解析行为不变。adapter 不持有请求执行：`route()` 在一次 `GET {baseUrl}/v1/models` preflight（证明代理可达且列出虚拟模型）之后返回配置的 provider/虚拟模型路由；任何失败记录冷却截止时间并重新抛出，使冷却窗口内的后续路由立即失败，而不是每个 Turn 都等满超时。

### 源码地图

| 文件 | 角色 |
|---|---|
| [`src/index.ts`](src/index.ts) | gate 插件、`ModelRouter` 接口、请求/决策类型、配置 schema |
| [`src/litellm.ts`](src/litellm.ts) | LiteLLM adapter：虚拟模型决策、preflight、失败冷却 |

### 行为说明

LiteLLM 的 auto router 是一个虚拟模型（例如由 `auto_router/complexity_router` 支撑的 `smart-router`），在代理内部对每个 chat-completions 请求分类，因此 adapter 的决策是稳定的 provider/虚拟模型路由，tier 选择对 harness 不透明。路由请求携带新 Turn 的 prompt 文本与附件事实；当前 adapter 不使用它们，但它们为未来在 harness 内分类的路由器保留。消费方每个 Turn 记录一行结构化日志（`router`、`provider`、`model`、可选 `tier`/`reason`、`latency`、`fallback`），永不展示给最终用户。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

包级契约对大多数消费方已足够；需要周边领域时再读这些。

- [agent 包](../agent/README.zh.md) — `ModelSelection` 类型与应用决策的 prompt-assembly 快照。
- [agent-default-model 包](../agent-default-model/README.zh.md) — 路由失败时回退到的部署默认模型。
- [Session controller](../../api/session-controller/README.zh.md) — 为每个新用户 Turn 路由的 prompt 边界。
- [Core 分组地图](../README.zh.md) — core 包如何组合。

-----

<a id="model-experience"></a>
## 模型体验

间接生效，经由消费方安装的 `ModelSelection`；请求组装与 provider adapter 拥有模型可见请求。

#### KV Cache 影响

一个用户 Turn 的每个 step 使用相同 provider/虚拟模型路由，harness 侧路由绝不拆分一个 Turn 的前缀。tier 选择发生在 LiteLLM 内部且按请求进行；其对缓存的影响见下方限制。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制定义了服务范围。它们是当前包的约束，不是任务清单。

- **tier 选择不透明** — LiteLLM 在内部对每个 chat-completions 请求分类，session 日志只记录虚拟路由，按 tier 的成本数据在代理自己的日志里。
- **Turn 内 tier 变动属于代理** — 一个 Turn 的两个请求可能落在不同 tier（LiteLLM 分类器改变判断时）；`session_affinity` 钉住整个 session，又与按 Turn 路由相矛盾。
- **手动选择对 session 永久生效** — session 日志一旦出现 `model/selection` 事件，路由器对该 session 永不再运行；没有按 session 重新加入自动路由的入口。
- **路由决策是日志不是 durable 事件** — 可观测性是结构化日志行；没有 session 事件记录一个 Turn 采用其路由的原因。
- 不发布 runtime invariant companion，因为 tier 分类由 LiteLLM 负责，package 只持有配置路由与进程内 cooldown；它没有可由 companion 独立观察并检测漂移的关系。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

LiteLLM Auto Routing 以 beta 发布（v1.94.x，2026 年 7 月），配置 key 可能变化；本 adapter 只依赖稳定的 `/v1/chat/completions` 调用与 `/v1/models` 列表，代理侧 tier 配置是部署方的风险。未来的 harness 内路由器（返回具体模型的分类器）无需消费方改动：决策已流经 `ModelSelection`，一旦连续 Turn 解析到不同路由，现有 model-switch notice 即开始触发。

</details>
