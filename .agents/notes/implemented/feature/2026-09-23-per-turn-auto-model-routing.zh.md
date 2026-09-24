# Agent Note: 自动路由为每个用户轮次选择模型路由

Status: implemented

[English](2026-09-23-per-turn-auto-model-routing.md) | 中文

## Problem

企业部署可以对终端用户隐藏模型选择，并按部署策略为每个新用户轮次选择路由。Session 日志会在 `request/header` 中记录实际路由，但 `model/selection` 事件表示用户有意选择模型；若把自动选择写成该事件，就会抹去维持自动路由所需的来源区别。

## Decision

**可选的 `ModelRouter` 会解析下一个请求的路由，但不写入手动选择事件。** Session controller 会在提示词组装前，为每个新用户轮次调用一次。加入当前轮次的 steer 不会调用路由器，同一轮次中的所有步骤会沿用 Harness 选定的 provider/model 路由。

消费方会把成功的决策应用到内存中的下一个请求选择。普通的 `request/header` 会记录模型实际使用的路由。每当出现 `model/selection` 事件，模型选择投影就会设置 `manual`，之后不会清除；因此，即使待处理选择已被消费，手动选择仍会在整个 Session 中保持优先。状态新增 `manual` 后，持久化 cache 版本也会递增；旧 checkpoint 会被丢弃，并从 Session 日志重新折叠。

LiteLLM adapter 会在 `/v1/models` 确认配置的虚拟模型可用后，经由该虚拟模型路由。代理会为每个请求选择 tier。预检失败或 provider 路由不可用时，会回退到部署默认模型并记录失败；预检失败后，进程内 cooldown 会让后续路由尝试快速失败。

## Alternatives considered

**把自动选择记录为 `model/selection`。** 否决：投影将无法区分用户选择与自动路由结果，第一次自动选择就会永久禁用后续路由。

**为每个路由决策新增持久事件。** 否决：模型需要的是实际 provider/model，而 `request/header` 已经记录该信息；路由解释属于可观测数据，继续留在日志中。

**在 Harness 中为每个模型请求单独路由。** 否决：同一轮次可能在步骤之间更换 provider/model，并重复代理预检。LiteLLM 会在稳定的虚拟模型后负责逐请求的 tier 分类。

## Consequences

- 用户手动选择的模型会在整个 Session 内保持有效；没有事件可以让该 Session 重新启用自动路由。
- Session 历史可以还原实际使用的模型路由，但无法还原路由器选择它的原因；结构化日志会在有数据时记录 router 原因与 tier。
- 同一轮次会沿用稳定的 provider/虚拟模型路由；LiteLLM 仍可为该轮次中的不同请求选择不同 tier。
- 路由器失败不会阻止 prompt 接收；该请求会使用部署默认模型。

## Testing

`packages/api/session-controller/tests/session-model-routing.host.spec.ts` 覆盖路由时机、手动选择优先级、回退和投影来源。`apps/web/tests/shipped-composition.e2e.ts` 会在随附的 Web 组合中启用实际 router 插件，检查 loopback LiteLLM 预检，并验证首个持久化的 `request/header` 使用路由后的模型。
