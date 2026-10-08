/** Model-facing task operations for timestamped action selection and reference cuts. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as json } from 'zod'
import type {} from '@deepseek-ai/dsh-script-cut'
import type { ScriptCutTaskId, ScriptCutView } from '@deepseek-ai/dsh-script-cut/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** Cordis plugin name. */
export const name = 'tool-script-cut'
/** Services required before registration. */
export const inject = ['tools', 'scriptCut']
/** Deployment choices belong to the task runtime. */
export interface Config {}
/** Loader configuration. */
export const Config = z.object({})

const interval = { type: 'array', items: { type: 'number' } } as const
const viewSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true }, sourceName: { type: 'string', required: true }, source: { type: 'string', required: true }, script: { type: 'string', required: true },
    stage: { type: 'string', required: true }, error: { type: 'string', required: true }, currentVersion: { type: 'number', required: true }, selectedVersion: { type: 'number', required: true },
    jobId: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
    versions: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { version: { type: 'number', required: true }, createdAt: { type: 'string', required: true }, review: { type: 'string', required: true } } } },
    beats: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
      id: { type: 'number', required: true }, text: { type: 'string', required: true }, src: { ...interval, required: true }, out: { ...interval, required: true },
      action: { type: 'string', required: true }, reason: { type: 'string', required: true }, support: { type: 'string', required: true }, gap: { type: 'string', required: true },
      core: { oneOf: [interval, { type: 'null' }], required: true }, speed: { type: 'number', required: true },
      alt: { type: 'array', required: true, items: { type: 'array', items: { oneOf: [{ type: 'number' }, { type: 'string' }] } } },
    } } },
    checks: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { level: { type: 'string', required: true }, check: { type: 'string', required: true }, detail: { type: 'string', required: true } } } },
    media: { type: 'object', required: true, additionalProperties: false, properties: { cut: { type: 'string', required: true }, voice: { type: 'string', required: true }, sample: { type: 'string', required: true }, source: { type: 'string', required: true }, reference: { type: 'string', required: true }, report: { type: 'string', required: true }, edl: { type: 'string', required: true } } },
  },
} as const

/** Materialize the declared canonical JSON fields from readonly review data. */
function toolView(view: ScriptCutView) {
  return { ...view, versions: view.versions.map(v => ({ ...v })), checks: view.checks.map(c => ({ ...c })),
    beats: view.beats.map(b => ({
      id: b.id, text: b.text, src: [...b.src], out: [...b.out], core: b.core === null ? null : [...b.core],
      speed: b.speed, action: b.action, reason: b.reason, support: b.support, gap: b.gap, alt: b.alt.map(a => [...a]),
    })),
  }
}

/**
 * Register task operations; model decisions and published facts enter tool history.
 * @param ctx - tool registry and local task runtime.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'script_cut',
    description: '按文案从一条原素材逐句选动作并裁剪拼接。先加载 script-cut skill。create 自动建档和计时；后台任务完成后 inspect 获取精确文档和目录图路径，用 read_image 看图，用 timeline 生成候选胶片条，用 shotlog 保存场记；填写 EDL，再 render。无需 Shell，不运行权限修复。不得猜动作或时间码。render 完成后 inspect(version=candidateVersion) 获取自检图并查看，写具体复核结果再 publish(version=candidateVersion)。正常流程自动交付样片，只有商品角色等关键信息不清楚才补问。修改已有结果时必须携带 taskId、baseVersion、beatId，只改这句。失败保留旧版；停止用 stop。restore 恢复旧版。后台等待会话完成通知，再读 job_output，不轮询。最终参考剪辑不含配音字幕，不调用下游视频生成。',
    parameters: {
      action: { type: 'string', enum: ['create', 'prepare', 'inspect', 'timeline', 'shotlog', 'render', 'publish', 'view', 'restore', 'stop'], required: true },
      taskId: { type: 'string', description: 'Task id returned by create; required except for create.' },
      sourcePath: { type: 'string', description: 'Uploaded or selected local source video; exactly one of sourcePath or recentTask.' },
      recentTask: { type: 'string', description: 'Reuse an imported source from the local operator’s recent tasks.' },
      script: { type: 'string', description: 'Complete script, required for create.' },
      statesJson: { type: 'string', description: 'JSON map of role/state names to visible descriptions. create sets known roles. First render may add observed states; existing role descriptions must remain equal. Published-task edits must preserve states.' },
      requirements: { type: 'string', description: 'Optional operator requirements.' },
      shotlog: { type: 'string', description: 'Timestamped source observations and missing actions; required for action=shotlog.' },
      start: { type: 'number', description: 'Source interval start in seconds for timeline.' },
      end: { type: 'number', description: 'Source interval end in seconds for timeline.' },
      beatsJson: { type: 'string', description: 'JSON array of complete sentence selections, required for render. Copy id/text from inspection and fill src/core/state/state_after/action/support/gap/reason/keys/alt. Do not repeat source paths, script, voice or task metadata. Clear support may omit gap; 示意/弱 must describe a gap. First render may merge adjacent clauses; later renders must keep all other sentences identical.' },
      baseVersion: { type: 'number', description: 'Current version fence, required for render/restore; 0 for first render.' },
      beatId: { type: 'number', description: 'Only this sentence may change when modifying an existing version.' },
      review: { type: 'string', description: 'Visual findings from both check images, required for publish.' },
      version: { type: 'number', description: 'Candidate version inspected for publish, or published version for view/restore.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        taskId: { type: 'string', required: true }, jobId: { type: 'string' }, directory: { type: 'string' },
        candidateVersion: { type: 'number' }, view: viewSchema,
        inspection: { type: 'object', additionalProperties: false, properties: { directory: { type: 'string', required: true }, edlJson: { type: 'string', required: true }, timingJson: { type: 'string', required: true }, selfcheckJson: { type: 'string', required: true }, shotlog: { type: 'string', required: true }, catalog: { type: 'array', required: true, items: { type: 'string' } }, checkImages: { type: 'array', required: true, items: { type: 'string' } } } },
        image: { type: 'string' },
      } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      presentationMeta: (args, value) => ({
        taskId: value.taskId, action: args.action,
        ...(value.view === undefined ? {} : { currentVersion: value.view.currentVersion }),
      }),
    },
    presentCall: args => ({ card: 'generic', title: '文案选段剪辑', kind: 'other', rawInput: args.action }),
    presentResult: (_args, result) => ({ card: 'generic', title: '文案选段剪辑', content: result.content }),
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (exec.agent === undefined) throw new Error('script_cut: an owning session is required')
      const runtime = ctx.scriptCut
      if (args.action === 'create') {
        if (args.script === undefined) throw new Error('script_cut: script is required')
        const states = args.statesJson === undefined
          ? undefined
          : json.record(json.string(), json.string()).parse(JSON.parse(args.statesJson))
        const taskId = await runtime.create({
          script: args.script, ...(args.sourcePath === undefined ? {} : { sourcePath: args.sourcePath }),
          ...(args.recentTask === undefined ? {} : { recentTask: args.recentTask as ScriptCutTaskId }),
          ...(states === undefined ? {} : { states }),
          ...(args.requirements === undefined ? {} : { requirements: args.requirements }),
        }, exec.agent, exec.signal)
        return runtime.prepare(taskId, exec.agent)
      }
      if (args.taskId === undefined) throw new Error('script_cut: taskId is required')
      const taskId = args.taskId as ScriptCutTaskId
      const owner = exec.agent.session.id
      switch (args.action) {
        case 'prepare': return runtime.prepare(taskId, exec.agent)
        case 'inspect': return { taskId, inspection: await runtime.inspect(taskId, owner, args.version) }
        case 'timeline':
          if (args.start === undefined || args.end === undefined) throw new Error('script_cut: start and end are required for timeline')
          return { taskId, image: await runtime.timeline(taskId, args.start, args.end, owner, exec.signal) }
        case 'shotlog':
          if (args.shotlog === undefined) throw new Error('script_cut: shotlog is required')
          return { taskId, directory: await runtime.writeShotlog(taskId, args.shotlog, owner) }
        case 'render':
          if (args.baseVersion === undefined || args.beatsJson === undefined) throw new Error('script_cut: baseVersion and beatsJson are required')
          return runtime.render(taskId, args.baseVersion, args.beatsJson, args.beatId, exec.agent,
            args.statesJson === undefined ? undefined : json.record(json.string(), json.string()).parse(JSON.parse(args.statesJson)))
        case 'publish':
          if (args.review === undefined || args.version === undefined) throw new Error('script_cut: review and inspected candidate version are required')
          return { taskId, view: toolView(await runtime.publish(taskId, args.version, args.review, owner)) }
        case 'restore':
          if (args.version === undefined || args.baseVersion === undefined) throw new Error('script_cut: version and baseVersion are required')
          return { taskId, view: toolView(await runtime.restore(taskId, args.version, args.baseVersion, owner)) }
        case 'stop': await runtime.stop(taskId, owner); return { taskId, view: toolView(await runtime.view(taskId, owner)) }
        case 'view': return { taskId, view: toolView(await runtime.view(taskId, owner, args.version)) }
        default: return assertNever(args.action)
      }
    },
  }))
}
