/** Model-facing task operations for timestamped action selection and reference cuts. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as json } from 'zod'
import type {} from '@deepseek-ai/dsh-script-cut'
import type { ScriptCutProbe, ScriptCutTaskId, ScriptCutView } from '@deepseek-ai/dsh-script-cut/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** Cordis plugin name. */
export const name = 'tool-script-cut'
/** Services required before registration. */
export const inject = ['tools']
/** Deployment choices belong to the task runtime. */
export interface Config {}
/** Loader configuration. */
export const Config = z.object({})

const interval = { type: 'array', items: { type: 'number' } } as const
const trimResult = {
  type: 'object', additionalProperties: false, properties: {
    duration: { type: 'number', required: true }, transcriptionAvailable: { type: 'boolean', required: true },
    retake: { type: 'string', enum: ['both', 'later', 'earlier', 'off'], required: true },
    retakes: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
      earlier: { ...interval, required: true }, later: { ...interval, required: true },
      similarity: { type: 'number', required: true }, auto: { type: 'boolean', required: true },
    } } },
    variants: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
      id: { type: 'string', required: true }, label: { type: 'string', required: true },
      keep: { type: 'string', enum: ['later', 'earlier', 'off'], required: true },
      video: { type: 'string', required: true }, download: { type: 'string', required: true },
      checkImage: { type: 'string', required: true }, segments: { type: 'array', required: true, items: interval },
      cuts: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        from: { type: 'number', required: true }, to: { type: 'number', required: true }, reason: { type: 'string', required: true },
      } } },
      length: { type: 'number', required: true }, rendered: { type: 'number', required: true },
    } } },
  },
} as const
const viewSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true }, sourceName: { type: 'string', required: true }, source: { type: 'string', required: true }, script: { type: 'string', required: true },
    mode: { type: 'string', enum: ['pick', 'trim'], required: true },
    trim: { oneOf: [{ type: 'null' }, trimResult], required: true },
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

const probeSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    duration: { type: 'number', required: true }, talkRatio: { type: 'number', required: true },
    speech: { type: 'array', required: true, items: interval },
    transcript: { oneOf: [{ type: 'null' }, { type: 'array', items: { type: 'string' } }], required: true },
    overlap: { oneOf: [{ type: 'null' }, { type: 'number' }], required: true },
    recommendation: { type: 'string', enum: ['pick', 'trim', 'ask'], required: true },
    transcriptionAvailable: { type: 'boolean', required: true },
  },
} as const

const intervalListPattern = /^\d+(?:\.\d+)?-\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?-\d+(?:\.\d+)?)*$/u

/** Reject model-supplied trim values that could be parsed as another CLI option. */
function validateTrimArgs(args: { keep?: string; drop?: string; noiseDb?: number; pauseSeconds?: number }): void {
  for (const [name, value] of [['keep', args.keep], ['drop', args.drop]] as const) {
    if (value === undefined) continue
    if (!intervalListPattern.test(value) || value.split(',').some((part) => {
      const [startText, endText] = part.split('-')
      const start = Number(startText), end = Number(endText)
      return !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start
    })) throw new Error(`script_cut: ${name} must be comma-separated increasing source intervals such as 22.7-38.2,40-41.5`)
  }
  if (args.noiseDb !== undefined && (!Number.isFinite(args.noiseDb) || args.noiseDb > 0)) {
    throw new Error('script_cut: noiseDb must be a finite number less than or equal to 0')
  }
  if (args.pauseSeconds !== undefined && (!Number.isFinite(args.pauseSeconds) || args.pauseSeconds <= 0)) {
    throw new Error('script_cut: pauseSeconds must be a finite number greater than 0')
  }
}

/** Materialize the declared canonical JSON fields from readonly review data. */
function toolView(view: ScriptCutView) {
  return { ...view, versions: view.versions.map(v => ({ ...v })), checks: view.checks.map(c => ({ ...c })),
    trim: view.trim === null ? null : {
      ...view.trim,
      retakes: view.trim.retakes.map(retake => ({ ...retake, earlier: [...retake.earlier], later: [...retake.later] })),
      variants: view.trim.variants.map(variant => ({
        ...variant, segments: variant.segments.map(segment => [...segment]), cuts: variant.cuts.map(cut => ({ ...cut })),
      })),
    },
    beats: view.beats.map(b => ({
      id: b.id, text: b.text, src: [...b.src], out: [...b.out], core: b.core === null ? null : [...b.core],
      speed: b.speed, action: b.action, reason: b.reason, support: b.support, gap: b.gap, alt: b.alt.map(a => [...a]),
    })),
  }
}

/** Materialize the speech intervals and transcript from readonly probe data. */
function toolProbe(probe: ScriptCutProbe) {
  return {
    ...probe,
    speech: probe.speech.map(interval => [...interval]),
    transcript: probe.transcript === null ? null : [...probe.transcript],
  }
}

/**
 * Register task operations; model decisions and published facts enter tool history.
 * @param ctx - tool registry and optional local task runtime.
 */
export function apply(ctx: Context): void {
  ctx.inject(['scriptCut'], register)
}

function register(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'script_cut',
    description: '为原素材选择按文案挑动作或口播去停顿模式。先加载 script-cut skill；create 默认 mode=pick、必须带文案，并启动建档计时；mode=trim 可不带文案，只导入素材。随后 probe 返回有声占比、说话段、可用粗转写、与文案重合度及 pick/trim/ask 建议。probe 只给建议；有人声但没有转写、或有声但与文案对不上时先问用户，用户明确说跳过口播文案、只剪停顿时直接选 trim。用户明确要求按文案重挑动作、给 AI 生成做参考或配音重剪时使用 pick。pick 模式按 skill 看 timestamped images、填写 EDL 并 render；render 完成后 inspect(version=candidateVersion) 查看全部自检图，再写具体画面复核结论并 publish。trim 模式用 trim 生成保留原声的停顿/重拍候选；同一版本可含留后一遍主版和留第一遍变体，界面默认只播放留后一遍主版。等待后台完成通知，再读 job_output；inspect 获取 segmentsJson 和每个变体的切点图，必须 read_image 查看后再 publish。review 写明各变体的切点画面、剪掉区间和原因。对用户的完成回复只有一两句，说明成片已好以及原片时长到成片时长，不要罗列时间点。trim 没有 EDL、beats、配音、字幕或关键词 sync 检查。keep/drop 使用逗号分隔的非负递增秒数区间；noiseDb 必须为有限数且 <=0，pauseSeconds 必须为有限正数。无需 Shell，不运行权限修复，不得猜动作或时间码。修改已有 pick 版本必须带 taskId、baseVersion、beatId，只改指定句；已发布的 pick 任务不能切到 trim。失败保留旧版；stop 停止计算，restore 恢复已发布旧版。不要轮询 job。最终参考剪辑不调用下游视频生成。',
    parameters: {
      action: { type: 'string', enum: ['create', 'prepare', 'probe', 'trim', 'inspect', 'timeline', 'shotlog', 'render', 'publish', 'view', 'restore', 'stop'], required: true },
      taskId: { type: 'string', description: 'Task id returned by create; required except for create.' },
      sourcePath: { type: 'string', description: 'Uploaded or selected local source video; exactly one of sourcePath or recentTask.' },
      recentTask: { type: 'string', description: 'Reuse an imported source from the local operator’s recent tasks.' },
      script: { type: 'string', description: 'Complete script, required for create mode=pick; omitted for explicit mode=trim.' },
      mode: { type: 'string', enum: ['pick', 'trim'], description: 'Initial task mode; defaults to pick. Unpublished tasks can switch to trim.' },
      statesJson: { type: 'string', description: 'JSON map of role/state names to visible descriptions. create sets known roles. First render may add observed states; existing role descriptions must remain equal. Published-task edits must preserve states.' },
      requirements: { type: 'string', description: 'Optional operator requirements.' },
      shotlog: { type: 'string', description: 'Timestamped source observations and missing actions; required for action=shotlog.' },
      start: { type: 'number', description: 'Source interval start in seconds for timeline.' },
      end: { type: 'number', description: 'Source interval end in seconds for timeline.' },
      beatsJson: { type: 'string', description: 'JSON array of complete sentence selections, required for render. Copy id/text from inspection and fill src/core/state/state_after/action/support/gap/reason/keys/alt. Do not repeat source paths, script, voice or task metadata. Clear support may omit gap; 示意/弱 must describe a gap. First render may merge adjacent clauses; later renders must keep all other sentences identical.' },
      baseVersion: { type: 'number', description: 'Current version fence, required for render/trim/restore; 0 for the first candidate.' },
      beatId: { type: 'number', description: 'Only this sentence may change when modifying an existing version.' },
      retake: { type: 'string', enum: ['both', 'later', 'earlier', 'off'], description: 'trim only. both keeps the later take in the main result and creates a same-version first-take variant when a retake is detected; later/earlier create one variant; off skips retake detection.' },
      keep: { type: 'string', description: 'trim only. Comma-separated nonnegative source intervals with increasing endpoints, for example 13.3-13.6,40-41.5.' },
      drop: { type: 'string', description: 'trim only. Comma-separated nonnegative source intervals with increasing endpoints, for example 22.7-38.2,40-41.5.' },
      noiseDb: { type: 'number', description: 'trim only. Finite silence threshold in dB, must be <= 0; omitted uses the script default.' },
      pauseSeconds: { type: 'number', description: 'trim only. Finite positive minimum silence duration; omitted uses the script default.' },
      review: { type: 'string', description: 'Visual findings from every checkImages path returned by inspect, required for publish.' },
      version: { type: 'number', description: 'Candidate version inspected for publish, or published version for view/restore.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        taskId: { type: 'string', required: true }, mode: { type: 'string', enum: ['pick', 'trim'] }, jobId: { type: 'string' }, directory: { type: 'string' },
        candidateVersion: { type: 'number' }, view: viewSchema,
        probe: probeSchema,
        inspection: { type: 'object', additionalProperties: false, properties: { mode: { type: 'string', enum: ['pick', 'trim'], required: true }, directory: { type: 'string', required: true }, segmentsJson: { type: 'string', required: true }, edlJson: { type: 'string', required: true }, timingJson: { type: 'string', required: true }, selfcheckJson: { type: 'string', required: true }, shotlog: { type: 'string', required: true }, catalog: { type: 'array', required: true, items: { type: 'string' } }, checkImages: { type: 'array', required: true, items: { type: 'string' } } } },
        image: { type: 'string' },
      } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      presentationMeta: (args, value) => ({
        taskId: value.taskId, action: args.action,
        ...(value.view === undefined ? {} : { currentVersion: value.view.currentVersion }),
        ...(value.view === undefined ? value.mode === undefined ? args.action === 'trim' ? { mode: 'trim' } : args.action === 'create' ? { mode: args.mode ?? 'pick' } : {} : { mode: value.mode } : { mode: value.view.mode }),
      }),
    },
    presentCall: args => ({ card: 'generic', title: '文案选段剪辑', kind: 'other', rawInput: args.action }),
    presentResult: (_args, result) => ({ card: 'generic', title: '文案选段剪辑', content: result.content }),
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (exec.agent === undefined) throw new Error('script_cut: an owning session is required')
      const runtime = ctx.scriptCut
      if (args.action === 'create') {
        const mode = args.mode ?? 'pick'
        if (mode === 'pick' && args.script === undefined) throw new Error('script_cut: script is required')
        const states = args.statesJson === undefined
          ? undefined
          : json.record(json.string(), json.string()).parse(JSON.parse(args.statesJson))
        const taskId = await runtime.create({
          ...(args.script === undefined ? {} : { script: args.script }), ...(args.mode === undefined ? {} : { mode: args.mode }),
          ...(args.sourcePath === undefined ? {} : { sourcePath: args.sourcePath }),
          ...(args.recentTask === undefined ? {} : { recentTask: args.recentTask as ScriptCutTaskId }),
          ...(states === undefined ? {} : { states }),
          ...(args.requirements === undefined ? {} : { requirements: args.requirements }),
        }, exec.agent, exec.signal)
        return mode === 'trim' ? { taskId, mode } : runtime.prepare(taskId, exec.agent)
      }
      if (args.taskId === undefined) throw new Error('script_cut: taskId is required')
      const taskId = args.taskId as ScriptCutTaskId
      const owner = exec.agent.session.id
      switch (args.action) {
        case 'prepare': return runtime.prepare(taskId, exec.agent)
        case 'probe': return { taskId, probe: toolProbe(await runtime.probe(taskId, owner, exec.signal)) }
        case 'trim': {
          if (args.baseVersion === undefined) throw new Error('script_cut: baseVersion is required for trim')
          validateTrimArgs(args)
          return runtime.trim(taskId, args.baseVersion, {
            ...(args.retake === undefined ? {} : { retake: args.retake }),
            ...(args.keep === undefined ? {} : { keep: args.keep }),
            ...(args.drop === undefined ? {} : { drop: args.drop }),
            ...(args.noiseDb === undefined ? {} : { noiseDb: args.noiseDb }),
            ...(args.pauseSeconds === undefined ? {} : { pauseSeconds: args.pauseSeconds }),
          }, exec.agent)
        }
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
