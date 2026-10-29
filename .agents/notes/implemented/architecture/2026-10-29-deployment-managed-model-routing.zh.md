# Agent Note: 部署侧管理的模型路由覆盖 DSH 各模型消费方

Status: implemented

[English](2026-10-29-deployment-managed-model-routing.md) | 中文

## 问题

产品部署把一部分模型工作路由到千问端点前面的网关。运维需要在不改每个租户 `cordis.yml`、不改用户设置、也不重启运行中 Host 的前提下切换某个功能所用的模型，而且各功能必须能独立切换：对话模型、图片与视频反推、得物判定、违禁视觉检测和商品角度识别。切换还必须可还原：Session 要记录每一轮由哪个模型产生，续跑的违禁检测报告只能在产生它的模型下继续。网关密钥不能进入设置或凭据存储，策略损坏时也不能悄悄把租户降级到部署并未选择的模型。

## 决策

- **一份策略文件，每个消费方一个槽位。** `DSH_MODEL_ROUTING_FILE` 指定一个 JSON 文件 `{ "version": 1, "routes": { "<slot>": { "provider": "qianwen", "model": "..." } | null } }`。`@deepseek-ai/dsh-util-values/managed-model-routing` 是唯一读取方，槽位名为 `conversation`、`imageToPrompt`、`videoToPrompt`、`dewuJudge`、`complianceVision` 和 `productAngle`。变量未设置时调用方配置保持不变；槽位为 `null` 时该功能沿用已配置路由；文件不可读、JSON 无效、槽位缺失或路由无效都会抛错。
- **独立的网关密钥。** `DSH_QIANWEN_KEY_FILE` 指定一个文件，去掉首尾空白后就是千问 API key。它在调用时读取，且不会出现在错误信息中。管理路由始终使用 `QIANWEN_BASE_URL`，即千问的 OpenAI 兼容端点。
- **对话在轮次边界切换。** `agent/turn-starting` 是在记录 `turn/start` 之后、领取首个步骤之前同步分发的实时事件。session-controller 在此读取 `conversation` 槽位，以策略模型选择提供方 `baoluo-qianwen`，并把切换记录为持久 `model/selection`；槽位为 null 且当前提供方正是该管理路由时，恢复 `agentDefaultModel.currentSelection()`。已开始的轮次保持启动时的模型。
- **管理型 LLM 入口。** 入口 id 为 `llm-pi-ai-qianwen` 的第二个 `@deepseek-ai/dsh-llm-pi-ai` 实例服务 `baoluo-qianwen`。该入口不配置设置项、不注册登录流程、不提供模型发现，也不维护设置驱动的目录；对 `apiKeyEnv: DSH_QIANWEN_MANAGED_KEY`，它读取密钥文件而不是凭据存储。
- **媒体消费方各读自己的槽位。** `image_to_prompt` 每次调用解析 `imageToPrompt`；视频分析服务每次分析解析 `videoToPrompt`，帽子参考计划继续使用其配置端点；`dewu_sourcing_run` 在任务启动时固定 `dewuJudge`；product-compliance 在报告启动时固定 `complianceVision`，把报告模型记为 `qianwen/<model>`，并在续跑时要求同一身份；product-pipeline 只为角度识别解析 `productAngle`，整品识别与详情分类保持原配置。管理请求用 `enable_thinking: false` 关闭千问思考；违禁检测从已存审计输入重建该字段，历史记录里显式的 `thinking` 字段优先。

## 考虑过的替代方案

- **每个插件各自读取策略。** 落选：文件格式、槽位名、密钥文件和失败规则会按包重复实现。共享一个子路径让术语和失败行为保持一致。
- **把 `agent/turn-starting` 作为 serial 事件分发。** 落选：等待监听器会让轮次的同步领取多一次微任务让出，改变循环文档与测试所依赖的唤醒、steering 和取消语义。模型选择是同步的，因此该事件使用同步 emit。
- **在 `agent/pre-step` 里做路由。** 落选：它按步骤运行，长轮次可能中途换模型并重复记录 `model/selection`。策略属于轮次边界。
- **运行时把选择写入 `cordis.yml` 或用户设置。** 落选：策略属于部署而非用户偏好；改写配置需要重启，还会把运维状态混进每个用户的状态。
- **策略不可读时回退到已配置模型。** 落选：静默降级会让工作按部署未选择的模型计费并产出。失败应当在轮次或请求上显式暴露。

## 影响

- 策略变更在下次轮次启动（对话）或下次调用、任务启动（媒体）时生效；已运行的工作保持原模型。
- 控制器里写死了管理对话的提供方名 `baoluo-qianwen`；部署若改用其他入口名需要改代码。
- 视频槽位按模型 id `qwen3.8-omni-flash` 推断是否支持音频；换成其他命名规则需要在策略里增加字段。
- `agent/turn-starting` 监听器不能 await。异步解析策略必须在事件之前完成或放到别处。
- 违禁检测的报告身份与千问思考字段都绑定到管理路由，因此策略变更后要恢复策略才能续跑报告。
