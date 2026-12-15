/**
 * Plain-language Chinese guide for the plugins this deployment composes: what
 * each one is for, and whether an operator ever needs to touch it. Keyed by
 * the Loader module name; rows without an entry fall back to the package's own
 * metadata. Wording is for a deployment administrator, not a package author.
 */

/** Coarse grouping shown as a tag, so infrastructure reads as "leave it alone". */
export type PluginGuideKind = 'core' | 'ui' | 'tool' | 'business' | 'policy' | 'admin'

/** One plugin's guide entry. */
export interface PluginGuide {
  readonly kind: PluginGuideKind
  /** What it does, in one plain sentence. */
  readonly what: string
  /** How to use it, or why it needs no attention. */
  readonly how?: string
}

const LEAVE = '基础组成部分，自动工作；不用管，也不建议停用。'

function g(kind: PluginGuideKind, what: string, how?: string): PluginGuide {
  return how === undefined ? { kind, what } : { kind, what, how }
}

const GUIDES: Readonly<Record<string, PluginGuide>> = {
  // ── Agent 运转 ──
  '@deepseek-ai/cordis-plugin-timer': g('core', '定时器服务，给其他插件提供延时、定时执行。', LEAVE),
  '@deepseek-ai/dsh-agent': g('core', 'AI 助手（Agent）的“户口本”：记录当前有哪些 AI 在跑。', LEAVE),
  '@deepseek-ai/dsh-agent-loop': g('core', 'AI 的“发动机”：一轮轮地想、调工具、再想，直到回答完。', LEAVE),
  '@deepseek-ai/dsh-agent-default-model': g('core', '决定新对话默认用哪个模型。', '默认模型在后台配置里定，前台用户直接发送即可。'),
  '@deepseek-ai/dsh-agent-instructions': g('core', '自动读取工作目录里的 AGENTS.md / CLAUDE.md，把里面的规矩告诉 AI。', '想让 AI 在某个项目里遵守特定规则，就在那个目录放 AGENTS.md。'),
  '@deepseek-ai/dsh-agent-preset': g('admin', '一个“智能体预设”（如标准模式）：规定这种模式下 AI 能用哪些工具。', '在「智能体预设」里查看；租户固定用标准模式。'),
  '@deepseek-ai/dsh-agent-preset-registry': g('admin', '智能体预设的总目录：标准、PTC、精简、创造等模式都登记在这里。', '默认是「标准模式」。'),
  '@deepseek-ai/dsh-agent-tool-presentation': g('core', '决定工具以什么形式展示给模型（逐个函数 / 写代码批量调）。', LEAVE),
  '@deepseek-ai/dsh-system-prompt': g('core', '把各插件的说明拼成发给模型的系统提示词。', LEAVE),
  '@deepseek-ai/dsh-intent-clarification-prompt': g('policy', '一段提示词规则：用用户的语言回复；意图不清楚时先问清楚再动手。', '自动生效，无需操作。'),
  '@deepseek-ai/dsh-persona': g('core', '给某个预设单独设定 AI 的人设/口吻。', LEAVE),
  '@deepseek-ai/dsh-tools': g('core', '工具总登记处：所有 AI 能用的工具都在这里注册、调度。', LEAVE),
  '@deepseek-ai/dsh-tool-call-timeout-policy': g('policy', '给工具调用设超时，卡太久就停掉并告诉 AI。', '自动生效。'),
  '@deepseek-ai/dsh-repeat-tool-reminder': g('policy', 'AI 反复做同一个工具调用时提醒它“你在原地打转”。', '自动生效。'),

  // ── 模型接入 ──
  '@deepseek-ai/dsh-llm': g('core', '调用大模型的统一入口，不管后面接的是哪家模型。', LEAVE),
  '@deepseek-ai/dsh-llm-deepseek': g('core', '接入 DeepSeek 官方模型。', '在设置 → 模型里填 API Key。'),
  '@deepseek-ai/dsh-llm-pi-ai': g('core', '接入其他模型厂商（OpenAI 兼容、豆包等）的通用适配器。', '在设置 → 模型里配置各厂商。'),
  '@deepseek-ai/dsh-llm-retry': g('policy', '模型请求偶尔失败（限流、超时）时自动重试，不让对话直接报错。', '自动生效。'),
  '@deepseek-ai/dsh-deepseek-llm-api-extensions': g('core', '给 DeepSeek 请求附加官方扩展字段。', LEAVE),
  '@deepseek-ai/dsh-deepseek-account-platform': g('core', 'DeepSeek 账号浏览器登录（桌面版用）。', '网页版一般用不到。'),
  '@deepseek-ai/dsh-token-meter': g('core', '估算对话占了多少 token，用来判断何时该压缩上下文。', LEAVE),

  // ── 上下文压缩 ──
  '@deepseek-ai/dsh-compaction-basic': g('core', '对话太长时自动把早期内容总结压缩，避免超出模型上限。', '自动生效；也可以在对话里输入 /compact 手动压缩。'),
  '@deepseek-ai/dsh-compaction-image-offload': g('core', '图片太多超出模型限制时，自动省略旧图片。', LEAVE),
  '@deepseek-ai/dsh-compaction-tool-result-pruner': g('core', '把特别长的工具输出截短，省上下文空间。', LEAVE),
  '@deepseek-ai/dsh-command-compact': g('tool', '/compact 命令：手动压缩当前对话。', '对话很长、AI 开始变慢或变糊涂时，在输入框输入 /compact。'),
  '@deepseek-ai/dsh-spill-local': g('core', '把超长的工具结果存成临时文件，AI 需要时再读回。', LEAVE),
  '@deepseek-ai/dsh-spill-policy': g('core', '决定工具结果多长就转存到文件。', LEAVE),

  // ── 会话存储 ──
  '@deepseek-ai/dsh-session': g('core', '会话（对话）本身的记录。', LEAVE),
  '@deepseek-ai/dsh-session-persistence-jsonl': g('core', '把每个会话保存到硬盘，重启后对话还在。', LEAVE),
  '@deepseek-ai/dsh-session-checkpoint-policy': g('core', '决定什么时候把会话写盘，防止崩溃丢数据。', LEAVE),
  '@deepseek-ai/dsh-session-projection': g('core', '从会话记录里算出当前状态（标题、进度等）给界面显示。', LEAVE),
  '@deepseek-ai/dsh-session-projection-cache': g('core', '缓存会话状态，让侧栏列表打开更快。', LEAVE),
  '@deepseek-ai/dsh-session-query-sqlite': g('core', '会话历史全文搜索。', LEAVE),
  '@deepseek-ai/dsh-session-reference': g('core', '支持在对话里 @ 另一个会话，把那边的内容带过来。', '输入框里输入 @ 选择会话。'),
  '@deepseek-ai/dsh-session-stats': g('core', '统计会话的轮数、耗时。', LEAVE),
  '@deepseek-ai/dsh-session-title': g('core', '管理会话标题。', LEAVE),
  '@deepseek-ai/dsh-session-title-first-prompt-llm': g('core', '根据第一句话让模型自动起会话标题。', '自动生效。'),
  '@deepseek-ai/dsh-session-turn-outline': g('core', '会话每一轮的目录，方便跳转。', LEAVE),
  '@deepseek-ai/dsh-session-telemetry-otel': g('admin', '把会话记录导出到外部监控系统（OpenTelemetry）。', '需要接监控平台时才配置，平时不用管。'),
  '@deepseek-ai/dsh-session-log-deepseek': g('core', '向 DeepSeek 官方上传会话日志（官方部署用）。', LEAVE),
  '@deepseek-ai/dsh-session-log-export': g('tool', '把会话日志打包成 ZIP 下载。', '会话标题栏「更多」→ 下载 Session 日志，或输入 /export。排查问题时很有用。'),
  '@deepseek-ai/dsh-storage': g('core', '通用存储中心。', LEAVE),
  '@deepseek-ai/dsh-storage-domain': g('core', '带校验的数据存储格式。', LEAVE),
  '@deepseek-ai/dsh-storage-json': g('core', '用 JSON 文件存数据。', LEAVE),
  '@deepseek-ai/dsh-attachment-local': g('core', '保存用户上传的图片和文件附件。', LEAVE),
  '@deepseek-ai/dsh-message-feedback': g('core', '保存用户对回答的点赞/点踩。', LEAVE),
  '@deepseek-ai/dsh-command-feedback': g('tool', '/feedback 命令：对当前会话写反馈。', '输入 /feedback，或点回答下方的点赞/点踩。'),

  // ── 执行环境与沙箱 ──
  '@deepseek-ai/dsh-sandbox-local': g('policy', '沙箱：限制 AI 执行命令时能碰哪些文件。', LEAVE),
  '@deepseek-ai/dsh-sandbox-policy': g('policy', '沙箱规则：AI 只能改工作区里的文件等。', '租户固定 workspace-write，只能改自己工作区。'),
  '@deepseek-ai/dsh-bash-sandbox': g('policy', '在沙箱里执行 bash 命令。', LEAVE),
  '@deepseek-ai/dsh-pwsh-sandbox': g('policy', '在沙箱里执行 PowerShell 命令（Windows）。', LEAVE),
  '@deepseek-ai/dsh-fs-sandbox': g('policy', '文件读写走沙箱：写文件只能写在工作区内。', LEAVE),
  '@deepseek-ai/dsh-fs-observation-policy': g('policy', '要求 AI 改文件前先读一遍，避免盲改。', '自动生效。'),
  '@deepseek-ai/dsh-permission-presets': g('policy', '权限模式（只读 / 可改工作区 / 完全放开）的定义。', '在设置 → 通用 → 权限里切换。'),
  '@deepseek-ai/dsh-user-approval': g('policy', '敏感操作先弹窗问人，同意才执行。', LEAVE),
  '@deepseek-ai/dsh-user-questions': g('core', 'AI 向用户提问的通道。', LEAVE),
  '@deepseek-ai/dsh-shell-env': g('core', '给 AI 执行的命令准备环境变量。', LEAVE),
  '@deepseek-ai/dsh-subprocess-local': g('core', '在服务器上启动子进程。', LEAVE),
  '@deepseek-ai/dsh-terminal': g('core', '持久终端会话（命令之间保留状态）。', LEAVE),
  '@deepseek-ai/dsh-terminal-bash': g('core', '持久终端用的 shell。', LEAVE),
  '@deepseek-ai/dsh-ptc-runtime-node': g('core', '在独立 Node 进程里跑 AI 写的程序（批量调用工具用）。', LEAVE),
  '@deepseek-ai/dsh-credentials-local': g('core', '在本机保存 API Key 等密钥。', LEAVE),
  '@deepseek-ai/dsh-authorization': g('core', '需要人登录授权才能拿到的凭据的获取流程。', LEAVE),

  // ── AI 工具 ──
  '@deepseek-ai/dsh-tool-bash': g('tool', 'AI 执行 bash 命令。', '对话里让 AI“运行某某命令”即可。'),
  '@deepseek-ai/dsh-tool-bash-persistent': g('tool', 'AI 执行 bash 命令，且命令之间保留状态（目录、变量）。', '由预设决定用哪个版本，不用管。'),
  '@deepseek-ai/dsh-tool-pwsh': g('tool', 'AI 执行 PowerShell 命令（Windows）。', '对话里让 AI“运行某某命令”即可。'),
  '@deepseek-ai/dsh-tool-pwsh-persistent': g('tool', 'AI 执行 PowerShell 命令，且保留状态。', '由预设决定用哪个版本，不用管。'),
  '@deepseek-ai/dsh-tool-fs': g('tool', 'AI 读、写、改文件，看图片。', '对话里让 AI 读/改某个文件即可。'),
  '@deepseek-ai/dsh-tool-fs-search': g('tool', 'AI 按文件名或内容搜索文件。', '自动使用。'),
  '@deepseek-ai/dsh-tool-ask-user': g('tool', 'AI 遇到需要你决定的事时，弹出选择题问你。', '看到输入框变成问题时，选答案或跳过即可。'),
  '@deepseek-ai/dsh-tool-todo': g('tool', 'AI 做多步任务时列待办清单并逐项打勾。', '自动出现在输入框上方。'),
  '@deepseek-ai/dsh-tool-present': g('tool', 'AI 把做好的文件“交付”给你，显示成可点击下载的卡片。', '自动使用。'),
  '@deepseek-ai/dsh-tool-jobs': g('tool', 'AI 管理后台任务（查看输出、停止）。商品套图等长任务靠它。', '自动使用；会话头部能看到后台任务列表。'),
  '@deepseek-ai/dsh-jobs-local': g('core', '后台任务的登记处。', LEAVE),
  '@deepseek-ai/dsh-tool-skill': g('tool', 'AI 加载“技能”（写好的操作手册）。', '输入 / 可以看到并选择技能。'),
  '@deepseek-ai/dsh-skill': g('core', '技能总目录。', LEAVE),
  '@deepseek-ai/dsh-skill-filesystem': g('admin', '从本地文件夹读取技能。', '把技能文件夹放进技能目录就会自动出现。'),
  '@deepseek-ai/dsh-skill-badge': g('tool', '一个示例技能：给产出加“powered by dsh”徽章。', '可以忽略。'),
  '@deepseek-ai/dsh-tool-subagent': g('tool', 'AI 把子任务派给“子助手”去做，自己汇总结果。', '复杂任务时 AI 自动使用。'),
  '@deepseek-ai/dsh-tool-subagent/model-selection-settings': g('admin', '设定子助手可以用哪些模型。', '管理员在插件页的 Subagent 卡片里配置。'),
  '@deepseek-ai/dsh-tool-subagent-control': g('tool', 'AI 给子助手发消息、打断它。', '自动使用。'),
  '@deepseek-ai/dsh-tool-subagent-control/list-agents': g('tool', 'AI 查看当前有哪些子助手。', '自动使用。'),
  '@deepseek-ai/dsh-subagent': g('core', '子助手机制的总开关。', LEAVE),
  '@deepseek-ai/dsh-subagent-fork-in-process': g('core', '子助手继承当前对话内容再开工。', LEAVE),
  '@deepseek-ai/dsh-subagent-spawn-in-process': g('core', '子助手从零开始干活。', LEAVE),
  '@deepseek-ai/dsh-tool-workflow': g('tool', 'AI 写一个编排脚本，同时派很多子助手并行干活。', '只有你明确要求“用工作流/多助手并行”时才会用。'),
  '@deepseek-ai/dsh-workflow-ptc': g('core', '工作流脚本的执行引擎。', LEAVE),
  '@deepseek-ai/dsh-tool-ralph': g('tool', '让新的 AI 围绕一个固定目标反复迭代（Ralph 循环）。', '默认关闭，很少用。'),
  '@deepseek-ai/dsh-goal': g('core', '会话的长期目标（跨多轮保持）。', LEAVE),
  '@deepseek-ai/dsh-goal-round-driver': g('core', '有目标时，AI 自动继续推进下一轮。', LEAVE),
  '@deepseek-ai/dsh-tool-goal': g('tool', 'AI 自己设定、更新长期目标。', '自动使用。'),
  '@deepseek-ai/dsh-command-goal': g('tool', '/goal 命令：你给会话设定一个长期目标，AI 会持续推进。', '输入 /goal 目标内容。'),
  '@deepseek-ai/dsh-plan-mode': g('tool', '计划模式：AI 先出方案给你审，同意后再动手。', '输入 /plan 进入；审完方案点确认。'),
  '@deepseek-ai/dsh-commands': g('core', '斜杠命令（/xxx）的登记处。', LEAVE),
  '@deepseek-ai/dsh-mcp-resources': g('tool', '让 AI 读取外部 MCP 服务器提供的资料。', '需要先配置 MCP 服务器，平时不用管。'),
  '@deepseek-ai/dsh-file-reference-local': g('tool', '输入 @ 时补全工作区里的文件名。', '输入框输入 @ 选文件，把文件交给 AI。'),
  '@deepseek-ai/dsh-web': g('core', '联网搜索/抓网页的统一入口。', LEAVE),
  '@deepseek-ai/dsh-tool-web': g('tool', 'AI 联网搜索、打开网页。', '需要配置搜索 Key；网页版默认关闭。'),
  '@deepseek-ai/dsh-web-fetch-http': g('core', '抓取公开网页内容。', LEAVE),
  '@deepseek-ai/dsh-web-search-deepseek': g('core', '用 DeepSeek 做联网搜索。', '在插件页「网页搜索」卡片里填 API Key。'),
  '@deepseek-ai/dsh-tool-cordis': g('tool', '创造模式专用：让 AI 查询系统内部接口，用来开发插件。', '普通使用不涉及。'),
  '@deepseek-ai/dsh-tool-cordis/host': g('core', '创造模式查询接口的服务端。', LEAVE),
  '@deepseek-ai/dsh-cordis-host-runner': g('core', '运行 AI 临时写的插件（服务端）。', LEAVE),
  '@deepseek-ai/dsh-cordis-client-runner': g('core', '运行 AI 临时写的插件（浏览器端）。', LEAVE),
  '@deepseek-ai/dsh-plugin-manager': g('admin', '插件管理：启停、安装、删除插件包。', '侧栏「插件」页；只有管理员可见。'),
  '@deepseek-ai/dsh-plugin-manager/tools': g('admin', '让 AI 通过对话管理插件（创造模式用）。', '普通使用不涉及。'),
  '@deepseek-ai/dsh-plugin-package-inventory-deepseek': g('core', '向 DeepSeek 官方上报插件清单（官方部署用）。', LEAVE),
  '@deepseek-ai/dsh-config-editor': g('admin', '保存配置修改并即时生效。', LEAVE),
  '@deepseek-ai/dsh-settings': g('admin', '设置页表单背后的读写服务。', LEAVE),
  '@deepseek-ai/dsh-hmr': g('core', '改代码/配置后不用重启就生效（热更新）。', LEAVE),
  '@deepseek-ai/dsh-workspace': g('core', '工作区（项目文件夹）列表。', LEAVE),
  '@deepseek-ai/dsh-managed-workspaces-local': g('admin', '网关租户的工作区管理：每人一个独立根目录。', '网关自动配置，不用动。'),
  '@deepseek-ai/dsh-workspace-changes': g('tool', '统计每轮对话改了哪些文件，并能逐个对比。', '回答结束时出现“改动文件”卡片，点开看差异。'),
  '@deepseek-ai/dsh-office-to-pdf': g('core', '把 Word/Excel/PPT 转成 PDF 以便预览。', LEAVE),
  '@deepseek-ai/dsh-host-directory-picker-auto': g('core', '选择文件夹的弹窗（自动判断用系统弹窗还是网页弹窗）。', '网关租户已关闭，由网关管理工作区。'),
  '@deepseek-ai/dsh-host-open-in-app': g('tool', '在本机编辑器/文件管理器里打开工作区（服务端）。', '会话头部「Open In...」按钮。'),
  '@deepseek-ai/dsh-host-plugin-inventory': g('core', '给这个插件列表提供数据。', LEAVE),
  '@deepseek-ai/dsh-host-webserver': g('core', '网页服务器本身。', LEAVE),
  '@deepseek-ai/dsh-typert-loader': g('core', '接口类型注册。', LEAVE),
  '@deepseek-ai/dsh-typert-registry': g('core', '接口类型注册表。', LEAVE),
  '@deepseek-ai/dsh-web-app': g('core', '网页版应用本体。', LEAVE),
  '@deepseek-ai/dsh-web-app/startup': g('core', '网页版启动流程。', LEAVE),
  '@deepseek-ai/dsh-entitlement-policy': g('admin', '权益与限额：谁能用哪些付费选项（生图模型、高清、张数），每天能用多少次。', '在网关管理台按角色配置。'),

  // ── 浏览器 ↔ 服务端通道 ──
  '@deepseek-ai/dsh-api-gateway': g('core', '浏览器和服务端之间的调用通道。', LEAVE),
  '@deepseek-ai/dsh-api-remotes': g('core', '汇总浏览器能调用的所有服务端接口。', LEAVE),
  '@deepseek-ai/dsh-api-session-controller': g('core', '会话的创建、发送、历史读取接口。', LEAVE),
  '@deepseek-ai/dsh-api-settings-controller': g('core', '设置与密钥的读写接口。', LEAVE),
  '@deepseek-ai/dsh-api-terminal-controller': g('core', '右侧栏终端的接口。', LEAVE),
  '@deepseek-ai/dsh-api-workspace-controller': g('core', '工作区列表的接口。', LEAVE),
  '@deepseek-ai/dsh-api-workspace-files': g('core', '工作区文件浏览的接口。', LEAVE),
  '@deepseek-ai/dsh-api-job-controller': g('core', '后台任务列表的接口。', LEAVE),
  '@deepseek-ai/dsh-api-account-controller': g('core', 'DeepSeek 账号登录状态接口（桌面版用）。', LEAVE),
  '@deepseek-ai/dsh-client-connection': g('core', '浏览器和服务端的连接（断线自动重连）。', LEAVE),
  '@deepseek-ai/dsh-client-file-upload': g('core', '浏览器上传文件。', LEAVE),
  '@deepseek-ai/dsh-client-hmr': g('core', '页面插件更新后自动同步。', LEAVE),
  '@deepseek-ai/dsh-client-locale': g('ui', '界面语言（中文/英文）。', '设置 → 通用 → 语言。'),
  '@deepseek-ai/dsh-client-modules': g('core', '浏览器端插件加载器。', LEAVE),
  '@deepseek-ai/dsh-client-resources': g('core', '浏览器端资源读取。', LEAVE),

  // ── 界面 ──
  '@deepseek-ai/dsh-client-ui-renderer': g('core', '页面渲染引擎。', LEAVE),
  '@deepseek-ai/dsh-client-ui-layout': g('ui', '整体三栏布局（侧栏、对话、右侧面板）。', LEAVE),
  '@deepseek-ai/dsh-client-ui-sidebar': g('ui', '左侧栏：新建会话、会话列表、设置入口。', LEAVE),
  '@deepseek-ai/dsh-client-ui-sidebar-right': g('ui', '右侧面板（文件、终端、预览都在这里打开）。', LEAVE),
  '@deepseek-ai/dsh-client-ui-sidebar-files': g('ui', '右侧面板的文件树。', '右侧面板里浏览工作区文件。'),
  '@deepseek-ai/dsh-client-ui-sidebar-terminal': g('ui', '右侧面板的终端。', '右侧面板点「新建终端」。'),
  '@deepseek-ai/dsh-client-ui-sidebar-documentpreview': g('ui', '右侧面板预览文档（Markdown、图片、PDF、Office）。', '点对话里的文件就会在右侧打开预览。'),
  '@deepseek-ai/dsh-client-ui-sidebar-browser': g('ui', '右侧面板里的小浏览器。', '网页版默认关闭。'),
  '@deepseek-ai/dsh-client-ui-session': g('core', '会话状态接到界面上。', LEAVE),
  '@deepseek-ai/dsh-client-ui-conversation': g('ui', '对话主界面的骨架（输入框、消息区）。', LEAVE),
  '@deepseek-ai/dsh-client-ui-chat': g('ui', '显示聊天消息、图片、复制/重试等按钮。', LEAVE),
  '@deepseek-ai/dsh-client-ui-tool': g('ui', '把 AI 的工具调用显示成卡片。', LEAVE),
  '@deepseek-ai/dsh-client-ui-trajectory': g('ui', '按时间线查看 AI 这一轮都做了什么。', '对话视图切到 Trajectory 标签，排查问题时有用。'),
  '@deepseek-ai/dsh-client-ui-attachment': g('ui', '上传附件、拖拽文件、点开大图。', '把文件拖进输入框即可。'),
  '@deepseek-ai/dsh-client-ui-approval': g('ui', 'AI 请求权限时弹出的“同意/拒绝”界面。', LEAVE),
  '@deepseek-ai/dsh-client-ui-user-questions': g('ui', 'AI 向你提问时的答题界面。', LEAVE),
  '@deepseek-ai/dsh-client-ui-commands': g('ui', '输入 / 弹出命令菜单。', '输入框输入 / 查看可用命令。'),
  '@deepseek-ai/dsh-client-ui-input-trigger': g('ui', '输入 / 或 @ 时弹出候选菜单。', LEAVE),
  '@deepseek-ai/dsh-client-ui-reference': g('ui', '输入 @ 引用文件或其他会话。', '输入框输入 @。'),
  '@deepseek-ai/dsh-client-ui-skill': g('ui', '输入 / 选技能，以及技能调用卡片。', LEAVE),
  '@deepseek-ai/dsh-client-ui-subagent': g('ui', '查看子助手的对话，会话头部显示子助手数量。', '会话头部点子助手数量查看。'),
  '@deepseek-ai/dsh-client-ui-jobs': g('ui', '会话头部的后台任务列表，可展开看实时输出。', '有后台任务时自动出现。'),
  '@deepseek-ai/dsh-client-ui-goal': g('ui', '输入框上方显示当前长期目标，可暂停/编辑。', LEAVE),
  '@deepseek-ai/dsh-client-ui-plan': g('ui', '计划模式开启时的徽章，点它退出。', LEAVE),
  '@deepseek-ai/dsh-client-ui-deliverables': g('ui', '回答末尾的“改动文件”“交付文件”卡片。', LEAVE),
  '@deepseek-ai/dsh-client-ui-workflow-run': g('ui', '工作流运行的展示卡片。', LEAVE),
  '@deepseek-ai/dsh-client-ui-message-feedback': g('ui', '回答下方的点赞/点踩和反馈弹窗。', LEAVE),
  '@deepseek-ai/dsh-client-ui-model-selection': g('ui', '输入框旁的模型选择器（/model）。', '只有管理员能看到；租户用后台默认模型。'),
  '@deepseek-ai/dsh-client-ui-permission-presets': g('ui', '权限模式切换（设置 → 通用，以及 /permission）。', LEAVE),
  '@deepseek-ai/dsh-client-ui-agent-preset': g('ui', '智能体预设的选择界面。', '只有管理员能看到；租户固定标准模式。'),
  '@deepseek-ai/dsh-client-ui-open-in-app': g('ui', '会话头部「Open In...」按钮：用本机软件打开工作区。', LEAVE),
  '@deepseek-ai/dsh-client-ui-schedule': g('ui', '显示定时提醒。', LEAVE),
  '@deepseek-ai/dsh-client-ui-theme': g('ui', '深色/浅色主题和字号。', '设置 → 通用。'),
  '@deepseek-ai/dsh-client-ui-brand-official': g('ui', 'DeepSeek 官方品牌 Logo。', LEAVE),
  '@deepseek-ai/dsh-client-ui-workspace': g('ui', '左侧栏的工作区和会话列表。', LEAVE),
  '@deepseek-ai/dsh-client-ui-workspace-managed': g('ui', '网关租户的“添加工作区”对话框。', LEAVE),
  '@deepseek-ai/dsh-client-ui-cordis': g('ui', '创造模式里临时插件的卡片和面板。', '普通使用不涉及。'),
  '@deepseek-ai/dsh-client-ui-gateway-account': g('ui', '左下角账号入口：显示当前登录人、管理台、退出登录。', LEAVE),
  '@deepseek-ai/dsh-client-ui-settings': g('core', '设置页的底座。', LEAVE),
  '@deepseek-ai/dsh-client-ui-settings-general': g('ui', '设置页外壳和「通用」分区。', LEAVE),
  '@deepseek-ai/dsh-client-ui-settings-models': g('admin', '设置 → 模型：配置模型厂商和 API Key。', '只有管理员能看到。'),
  '@deepseek-ai/dsh-client-ui-settings-account': g('ui', 'DeepSeek 账号设置页（桌面版用）。', '网页版不显示。'),
  '@deepseek-ai/dsh-client-ui-settings-plugins': g('admin', '设置 → 内置插件（就是当前这一页）。', '只有管理员能看到。'),
  '@deepseek-ai/dsh-client-ui-settings-plugin-inventory': g('admin', '当前这个插件列表。', '只有管理员能看到。'),
  '@deepseek-ai/dsh-client-ui-plugin-manager': g('admin', '左侧栏「插件」页：启停、安装插件包。', '只有管理员能看到；操作会影响整个后端，谨慎使用。'),
  '@deepseek-ai/dsh-client-ui-settings-shell': g('admin', '插件页的「终端」卡片：命令超时、输出上限。', '侧栏「插件」→ 终端。'),
  '@deepseek-ai/dsh-client-ui-settings-agent-loop': g('admin', '插件页的「Agent 循环」卡片：一次最多并行几个工具调用。', '侧栏「插件」→ Agent 循环。'),
  '@deepseek-ai/dsh-client-ui-settings-subagent': g('admin', '插件页的「Subagent」卡片：子助手嵌套深度、并行数、可用模型。', '侧栏「插件」→ Subagent。'),
  '@deepseek-ai/dsh-client-ui-settings-web-search': g('admin', '插件页的「网页搜索」卡片：搜索 API Key 和次数上限。', '侧栏「插件」→ 网页搜索。'),

  // ── 媒体生成 ──
  '@deepseek-ai/dsh-image-generation': g('core', '生图服务核心：统一对接生图厂商。', '厂商地址和 Key 在部署配置里。'),
  '@deepseek-ai/dsh-tool-generate-image': g('tool', 'AI 在对话中调用生图（generate_image）。', '直接对 AI 说“帮我画…”。'),
  '@deepseek-ai/dsh-image2-mode': g('business', '组图模式的服务端：生成、重新生成、拆分镜、历史和收藏模板。', '在输入框工具行点「图片生成」使用。'),
  '@deepseek-ai/dsh-client-ui-image2': g('business', '生成图片（组图）界面：选模板/模型/清晰度/比例/张数，@主体引用，历史记录。', '输入框工具行点「图片生成」。'),
  '@deepseek-ai/dsh-tool-generate-video': g('business', '直接生成短视频：选模型、比例和时长后发送。', '输入框工具行点「视频生成」。'),
  '@deepseek-ai/dsh-client-ui-generate-video': g('business', '「视频生成」入口，以及结果播放和下载。', '输入框工具行点击。'),
  '@deepseek-ai/dsh-tool-image-to-prompt': g('business', '图片反推提示词：把一张图变成中文生图提示词。', '附上图片后在输入框工具行点「图片反推」。'),
  '@deepseek-ai/dsh-ui-image-to-prompt': g('business', '「图片反推」按钮。', '附图后在输入框工具行点击。'),
  '@deepseek-ai/dsh-tool-video-to-prompt': g('business', '视频反推：把视频拆成逐镜头拉片表和可复用的视频提示词。', '输入框工具行点「视频反推」，粘贴抖音分享链接或选本地视频。'),
  '@deepseek-ai/dsh-ui-video-to-prompt': g('business', '「视频反推」按钮。', '输入框工具行点击。'),
  '@deepseek-ai/dsh-video-resolve': g('core', '把视频分享链接变成可下载的视频。', LEAVE),
  '@deepseek-ai/dsh-video-resolve-douyin': g('core', '解析抖音分享链接，下载无水印视频。', LEAVE),
  '@deepseek-ai/dsh-media-upload': g('core', '把大文件上传成可访问的链接。', LEAVE),
  '@deepseek-ai/dsh-media-upload-tos': g('core', '上传到火山引擎 TOS 存储。', LEAVE),
  '@deepseek-ai/dsh-script-cut': g('business', '按文案挑动作：在本机用 Python 把原素材剪成参考视频。', '在普通聊天里附上视频和完整文案。需要本机 Python、FFmpeg；粗转写只在 Windows 上可用。'),
  '@deepseek-ai/dsh-tool-script-cut': g('business', '让 AI 按文案挑动作并剪参考视频。', '在普通聊天里附上视频和完整文案。'),
  '@deepseek-ai/dsh-ui-script-cut': g('business', '按文案挑动作的成片播放、审片、下载和详情。', '处理过任务的回复下方点「打开审片」。'),

  // ── 业务功能 ──
  '@deepseek-ai/dsh-product-pipeline': g('business', '商品套图生成：抠图、主图、SKU 图、详情图、拼版，一次跑完一个货号。', '输入框工具行点「商品套图」，选货号文件夹后发送。'),
  '@deepseek-ai/dsh-tool-product-pipeline': g('business', 'AI 启动商品套图任务（后台运行）。', '通过「商品套图」按钮使用。'),
  '@deepseek-ai/dsh-ui-product-pipeline': g('business', '「商品套图」按钮和配置面板。', '输入框工具行点击。'),
  '@deepseek-ai/dsh-product-compliance': g('business', '商品违禁检测：检查商品链接、图片和文案里的违规风险。', '输入框工具行点「商品违禁检测」。'),
  '@deepseek-ai/dsh-tool-product-compliance': g('business', '让 AI 发起商品违禁检测，或读取已有报告。', '通过「商品违禁检测」或追问报告使用。'),
  '@deepseek-ai/dsh-ui-product-compliance': g('business', '「商品违禁检测」按钮、素材分组和报告。', '输入框工具行点击。'),
  '@deepseek-ai/dsh-experimental-tool-dewu-bridge': g('business', '得物以图搜图：用连着电脑的安卓手机在得物 App 里搜同款。', '对 AI 说“去得物搜这张图”；需要手机 USB 连着服务器。'),
  '@deepseek-ai/dsh-experimental-tool-dewu-sourcing': g('business', '1688 选品：批量拿 1688 商品去得物搜，找出得物上还没人卖的款，出 CSV 报告。', '输入框工具行点「1688 筛款」。'),
  '@deepseek-ai/dsh-experimental-ui-dewu-sourcing': g('business', '「1688 筛款」按钮和结果卡片。', '输入框工具行点击。'),
  '@deepseek-ai/dsh-experimental-tool-luopan': g('business', '罗盘查询：让 AI 查抖音罗盘榜单监控数据（排名、商品）。', '直接问 AI“今天罗盘榜单…”。'),
  '@deepseek-ai/dsh-experimental-ui-tool-luopan': g('business', '罗盘查询结果的列表卡片（带主图和排名变化）。', LEAVE),
  '@deepseek-ai/dsh-experimental-feedback-ledger': g('business', '把好评、差评和反馈连同被评价的那一轮问答记到本机台账，供管理台汇总。', '自动运行，不需要 AI 参与。'),
  '@deepseek-ai/dsh-experimental-luopan-report': g('business', '罗盘每日报告投递：采集端推来的数据自动变成每日报告卡片。', '自动运行，不需要 AI 参与。'),
  '@deepseek-ai/dsh-experimental-ui-luopan-report': g('business', '罗盘每日报告卡片和侧栏阅读，可基于报告追问。', '报告出现后点开阅读，或直接追问。'),
}

/**
 * Look up the guide for one Loader module.
 * @param moduleName - the Loader row's module name.
 * @returns the guide entry, or undefined when none is written for it.
 */
export function pluginGuideOf(moduleName: string): PluginGuide | undefined {
  return GUIDES[moduleName]
}
