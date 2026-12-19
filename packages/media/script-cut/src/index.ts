/** Local script-cut task runtime: Python calculations, isolated versions and review delivery. */
import { randomUUID } from 'node:crypto'
import { copyFile, cp, mkdir, readdir, realpath, stat, writeFile, readFile, lstat } from 'node:fs/promises'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type { JobHandle, JobId } from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillProvider } from '@deepseek-ai/dsh-skill'
import { parse as parseYaml } from 'yaml'
import { z as json } from 'zod'
import { beatSchema, checkSchema, edlSchema, reportSchema, taskSchema, probeSchema, segmentsSchema, trimRequestSchema, type Edl, type Task } from './data.ts'
import { mediaResponse, readJson, writeJson } from './files.ts'
import type { ScriptCutInspection, ScriptCutMode, ScriptCutProbe, ScriptCutRecent, ScriptCutTaskId, ScriptCutTrimRequest, ScriptCutView } from './types.ts'

declare module '@deepseek-ai/cordis' { interface Context { scriptCut: ScriptCutRuntime } }
declare module '@deepseek-ai/dsh-jobs' { interface JobKindMap { 'script-cut': 'script-cut' } }

/** Local task deployment and subprocess budgets. */
export interface Config {
  /** Absolute persistent task root; required. */
  rootDir: string
  /** Local source roots accepted for imports, including the upload cache. */
  sourceRoots: string[]
  /** Python executable with the skill's requirements installed. */
  python?: string
  /** Calculator scripts; omitted uses the packaged current skill. */
  scriptsDir?: string
  /** Per-stage timeout in milliseconds. */
  timeoutMs?: number
  /** Managed-process termination grace in milliseconds. */
  graceMs?: number
  /** Collected diagnostic bytes per subprocess stream. */
  outputBytes?: number
  /** Maximum imported video bytes. */
  maxSourceBytes?: number
  /** Maximum task summaries in the recent menu. */
  recentLimit?: number
  /** Select motion analysis without downloading pose weights. */
  motionOnly?: boolean
}
/** Loader validation and deployment defaults. */
export const Config: Schema<Config> = z.object({
  rootDir: z.string().required(), sourceRoots: z.array(z.string()).required(),
  python: z.string().default('python'), scriptsDir: z.string(),
  timeoutMs: z.number().min(1).default(900_000), graceMs: z.number().min(1).default(3000),
  outputBytes: z.number().min(1).default(64 * 1024), maxSourceBytes: z.number().min(1).default(1024 * 1024 * 1024),
  recentLimit: z.number().min(1).default(30), motionOnly: z.boolean().default(true),
})

interface ConnectionRoutes {
  readonly fetch: { register(route: { path: string; methods: readonly ('GET' | 'HEAD')[]; requestBody: 'buffered'; fetch: (request: Request) => Promise<Response> }): () => Promise<void> }
}
/** Intake facts used to create a task; recentTask reuses its persistent source. */
export interface ScriptCutCreateRequest {
  readonly mode?: ScriptCutMode
  readonly sourcePath?: string
  readonly recentTask?: ScriptCutTaskId
  readonly script?: string
  readonly states?: Readonly<Record<string, string>>
  readonly requirements?: string
}
/** A background stage handle and the directory whose images the model must inspect. */
export interface ScriptCutStarted {
  readonly taskId: ScriptCutTaskId
  readonly jobId: JobId
  readonly directory: string
  readonly candidateVersion?: number
}

/**
 * Local task owner; one live calculation or version mutation per task.
 * Completed versions survive restart, while unfinished stages become interrupted.
 */
export default class ScriptCutRuntime extends Service {
  static inject = ['subprocess', 'jobs', 'skills']
  static Config = Config
  private readonly root: string
  private readonly scripts: string
  private readonly config: Required<Omit<Config, 'scriptsDir'>>
  private readonly busy = new Set<string>()
  private readonly live = new Map<string, { controller: AbortController; done: Promise<void>; jobId: JobId }>()
  private readonly lifecycle = new AbortController()
  private readonly foreground = new Set<Promise<void>>()
  private readonly ready: Promise<void>

  constructor(ctx: Context, config: Config) {
    super(ctx, 'scriptCut')
    if (!path.isAbsolute(config.rootDir) || config.sourceRoots.some(root => !path.isAbsolute(root))) throw /* plain-error: ScriptCutRuntime throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: rootDir and sourceRoots must be absolute paths')
    this.root = path.resolve(config.rootDir)
    this.scripts = config.scriptsDir === undefined ? fileURLToPath(new URL('../skill/scripts/', import.meta.url)) : path.resolve(config.scriptsDir)
    if (!statSync(path.join(this.scripts, 'init_job.py')).isFile()) throw /* plain-error: ScriptCutRuntime throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: scriptsDir must contain the calculators')
    this.config = { rootDir: config.rootDir, sourceRoots: config.sourceRoots, python: config.python ?? 'python', timeoutMs: config.timeoutMs ?? 900_000, graceMs: config.graceMs ?? 3000, outputBytes: config.outputBytes ?? 65536, maxSourceBytes: config.maxSourceBytes ?? 1024 ** 3, recentLimit: config.recentLimit ?? 30, motionOnly: config.motionOnly ?? true }
    this.ready = this.recover()
    this.registerSkill()
    this.ctx.effect(() => async () => {
      this.lifecycle.abort()
      for (const run of this.live.values()) run.controller.abort()
      await Promise.all([...this.live.values()].map(run => run.done))
      await Promise.all(this.foreground)
      await this.ready
    }, 'script-cut: calculations')
    this.ctx.inject(['connection'], (scope) => {
      const connection = Reflect.get(scope, 'connection') as ConnectionRoutes
      scope.effect(() => connection.fetch.register({
        path: '/api/script-cut', methods: ['GET', 'HEAD'], requestBody: 'buffered',
        fetch: request => this.fetch(request),
      }), 'script-cut: review route')
    })
  }

  private foregroundOperation<T>(run: () => Promise<T>): Promise<T> {
    if (this.lifecycle.signal.aborted) return Promise.reject(/* plain-error: foregroundOperation constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('script-cut: runtime is stopping'))
    const operation = Promise.resolve().then(run)
    const settled = operation.then(() => undefined, () => undefined)
    this.foreground.add(settled)
    void settled.then(() => { this.foreground.delete(settled) })
    return operation
  }

  private registerSkill(): void {
    const file = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url))
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(raw)
    if (front === null || front[1] === undefined) throw /* plain-error: registerSkill throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: bundled skill requires frontmatter')
    const meta = json.object({ name: json.literal('script-cut'), description: json.string().min(1) }).parse(parseYaml(front[1]))
    const candidate: SkillCandidate = { name: meta.name, description: meta.description, invocation: { modelInvocable: true, userInvocable: true }, provider: 'script-cut-bundled', source: 'bundled', rank: BUNDLED_SKILL_RANK, resourceBase: { kind: 'directory', path: path.dirname(file) }, locator: file, path: file }
    const provider: SkillProvider = { name: 'script-cut-bundled', list: () => Promise.resolve([candidate]), get: () => {
      const { rank: _rank, locator: _locator, ...summary } = candidate
      return Promise.resolve({ ...summary, content: raw.slice(front[0].length).trim() })
    } }
    this.ctx.skills.registerProvider(() => provider)
  }

  private directory(id: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id)) throw /* plain-error: directory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: invalid task id')
    return path.join(this.root, id)
  }
  private async load(id: ScriptCutTaskId, session: SessionId): Promise<Task> {
    await this.ready
    const task = taskSchema.parse(await readJson(path.join(this.directory(id), 'task.json')))
    if (task.id !== id || task.sessionId !== session) throw /* plain-error: load throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: task belongs to another session')
    return task
  }
  private async save(task: Task): Promise<void> { await writeJson(path.join(this.directory(task.id), 'task.json'), task) }
  private claim(id: string): void {
    if (this.lifecycle.signal.aborted) throw /* plain-error: claim throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: runtime is stopping')
    if (this.busy.has(id)) throw /* plain-error: claim throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: this task already has a modification in progress')
    this.busy.add(id)
  }
  private async recover(): Promise<void> {
    await mkdir(this.root, { recursive: true })
    await stat(path.join(this.scripts, 'init_job.py'))
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/u.test(entry.name)) continue
      const manifest = path.join(this.root, entry.name, 'task.json')
      try { await stat(manifest) } catch (error: unknown) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
        throw error
      }
      const task = taskSchema.parse(await readJson(manifest))
      if (['created', 'indexing', 'timing', 'selecting', 'rendering', 'checking', 'reviewing'].includes(task.stage)) {
        task.stage = 'interrupted'; task.error = 'The previous calculation was interrupted. Retry this task.'
        await this.save(task)
      }
    }
  }
  private async python(script: string, args: readonly string[], signal: AbortSignal, cwd: string): Promise<string> {
    signal.throwIfAborted()
    const deadline = AbortSignal.timeout(this.config.timeoutMs)
    const child = this.ctx.subprocess.spawn({
      argv: [this.config.python, path.join(this.scripts, script), ...args], cwd,
      stdio: { stdin: 'ignore', stdout: { maxBytes: this.config.outputBytes }, stderr: { maxBytes: this.config.outputBytes } },
      graceMs: this.config.graceMs, signal: AbortSignal.any([signal, deadline]),
      env: { PYTHONIOENCODING: 'utf-8' },
    })
    try {
      const outcome = await child.done
      signal.throwIfAborted()
      if (deadline.aborted) throw /* plain-error: python throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: ${script} exceeded the stage timeout`)
      if (outcome.exitCode !== 0) throw /* plain-error: python throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: ${script} failed (${outcome.exitCode}, ${outcome.signal}): ${child.collected.stderr?.readFrom(0).text ?? ''}\n${child.collected.stdout?.readFrom(0).text ?? ''}`)
      return child.collected.stdout?.readFrom(0).text ?? ''
    } finally { child.terminate(); await child.waitForExit() }
  }

  /**
   * Create a task and import its video into persistent local storage.
   * @param request - video, optional workflow, and script and product roles required by pick mode.
   * @param owner - session owning the task and background stages.
   * @param signal - cancellation during intake.
   * @returns the new task id.
   */
  async create(request: ScriptCutCreateRequest, owner: Agent, signal: AbortSignal): Promise<ScriptCutTaskId> {
    return await this.foregroundOperation(() => this.createTask(request, owner, AbortSignal.any([signal, this.lifecycle.signal])))
  }

  private async createTask(request: ScriptCutCreateRequest, owner: Agent, signal: AbortSignal): Promise<ScriptCutTaskId> {
    await this.ready
    signal.throwIfAborted()
    if (this.lifecycle.signal.aborted) throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: runtime is stopping')
    const mode = request.mode ?? 'pick'
    const script = request.script?.trim() ?? ''
    if ((mode === 'pick' && script === '') || (request.sourcePath === undefined) === (request.recentTask === undefined)) {
      throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(mode === 'pick'
        ? 'script-cut: provide a script and exactly one sourcePath or recentTask'
        : 'script-cut: provide exactly one sourcePath or recentTask')
    }
    const id = randomUUID() as ScriptCutTaskId
    const directory = this.directory(id)
    let source: string
    let sourceName: string
    if (request.recentTask !== undefined) {
      const recent = taskSchema.parse(await readJson(path.join(this.directory(request.recentTask), 'task.json')))
      const relative = path.relative(this.root, recent.source)
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: recent source is outside local task storage')
      source = recent.source; sourceName = recent.sourceName
    } else {
      const inputPath = request.sourcePath
      if (inputPath === undefined) throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: sourcePath is required')
      const original = await realpath(inputPath)
      const roots = await Promise.all(this.config.sourceRoots.map(root => realpath(root)))
      if (!roots.some((root) => { const relative = path.relative(root, original); return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) })) throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: video is outside configured sourceRoots')
      const info = await stat(original)
      if (!info.isFile() || info.size > this.config.maxSourceBytes || !/\.(mov|mp4|mkv|webm|avi)$/iu.test(original)) throw /* plain-error: createTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: source must be a supported video within maxSourceBytes')
      sourceName = path.basename(original)
      source = path.join(directory, `source${path.extname(original).toLowerCase()}`)
      await mkdir(directory, { recursive: true })
      await copyFile(original, source)
      const oldIndex = path.join(path.dirname(original), `${path.parse(original).name}.index`)
      try { await stat(oldIndex) } catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
      // Source indexes are an optional cache; only an existing directory is copied.
      const entries = await readdir(path.dirname(original), { withFileTypes: true })
      if (entries.some(entry => entry.name === path.basename(oldIndex) && entry.isDirectory())) {
        await cp(oldIndex, path.join(directory, 'source.index'), {
          recursive: true,
          filter: async file => !(await lstat(file)).isSymbolicLink(),
        })
      }
    }
    await mkdir(path.join(directory, 'draft'), { recursive: true })
    if (mode === 'pick') {
      const args = [path.join(directory, 'draft'), '--source', source, '--script', request.script ?? '']
      for (const [key, value] of Object.entries(request.states ?? {})) args.push('--state', `${key}=${value}`)
      await this.python('init_job.py', args, signal, directory)
    }
    const task: Task = { id, mode, sessionId: owner.session.id, source, sourceName, script, requirements: request.requirements ?? '', createdAt: new Date().toISOString(), currentVersion: 0, nextVersion: 1, versions: [], stage: 'created', error: '', candidate: null }
    await this.save(task)
    return id
  }

  /**
   * Detect source speech and compare rough transcription with the task's script.
   * @param id - imported task whose source is analyzed.
   * @param owner - owning session.
   * @param signal - cancellation while probing.
   * @returns speech intervals and a workflow recommendation; unavailable transcription with speech recommends asking.
   */
  async probe(id: ScriptCutTaskId, owner: SessionId, signal: AbortSignal): Promise<ScriptCutProbe> {
    return await this.foregroundOperation(async () => {
      this.claim(id)
      try {
        const task = await this.load(id, owner)
        const stdout = await this.python('trim_pauses.py', [task.source, '--probe', '--json', `--script=${task.script}`], AbortSignal.any([signal, this.lifecycle.signal]), this.directory(id))
        return probeSchema.parse(JSON.parse(stdout))
      } finally { this.busy.delete(id) }
    })
  }

  /**
   * Trim source pauses and retakes into a fresh immutable candidate with original audio.
   * @param id - imported task or an existing trim task.
   * @param baseVersion - current published version fence.
   * @param request - optional calculator overrides; omitted values retain its defaults.
   * @param owner - owning agent and background job owner.
   * @returns background handle and the new candidate directory.
   */
  async trim(id: ScriptCutTaskId, baseVersion: number, request: ScriptCutTrimRequest, owner: Agent): Promise<ScriptCutStarted> {
    return await this.foregroundOperation(() => this.trimTask(id, baseVersion, request, owner))
  }

  private async trimTask(id: ScriptCutTaskId, baseVersion: number, request: ScriptCutTrimRequest, owner: Agent): Promise<ScriptCutStarted> {
    const options = trimRequestSchema.parse(request)
    this.claim(id)
    let allocated: Task | undefined
    try {
      const task = await this.load(id, owner.session.id)
      if (baseVersion !== task.currentVersion) throw /* plain-error: trimTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: the current version changed; reload before modifying')
      if (task.mode !== 'trim' && (task.currentVersion !== 0 || task.versions.length > 0)) throw /* plain-error: trimTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: published pick tasks cannot switch to trim; create a new task')
      const version = task.nextVersion++
      const directory = path.join(this.directory(id), `v${version}`)
      task.mode = 'trim'; task.candidate = { version, directory: `v${version}`, baseVersion }; task.stage = 'rendering'; task.error = ''
      await this.save(task)
      allocated = task
      await mkdir(path.join(directory, 'out'), { recursive: true })
      const args = [task.source, directory]
      if (options.retake !== undefined) args.push(`--retake=${options.retake}`)
      if (options.keep !== undefined) args.push(`--keep=${options.keep}`)
      if (options.drop !== undefined) args.push(`--drop=${options.drop}`)
      if (options.noiseDb !== undefined) args.push(`--noise=${options.noiseDb}`)
      if (options.pauseSeconds !== undefined) args.push(`--pause=${options.pauseSeconds}`)
      return this.launch(task, owner, directory, async (signal, progress) => {
        await progress('rendering')
        await this.python('trim_pauses.py', args, signal, directory)
        await progress('checking')
        await this.trimOutputs(task, directory)
        await progress('reviewing')
      })
    // Each launch path records its own failed stage before rethrowing; the two blocks
    // sit in different task transitions and save different payloads.
    /* jscpd:ignore-start */
    } catch (error: unknown) {
      this.busy.delete(id)
      if (allocated !== undefined) {
        allocated.stage = 'failed'; allocated.error = error instanceof Error ? error.message : String(error)
        await this.save(allocated)
      }
      throw error
    }
    /* jscpd:ignore-end */
  }

  private async trimOutputs(task: Task, directory: string): Promise<json.infer<typeof segmentsSchema>> {
    const result = segmentsSchema.parse(await readJson(path.join(directory, 'out/segments.json')))
    if (result.source !== task.source) throw /* plain-error: trimOutputs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: trim output belongs to another source')
    for (const variant of Object.values(result.variants)) {
      for (const file of [variant.file, variant.sheet]) {
        const info = await lstat(path.join(directory, 'out', file))
        if (!info.isFile() || info.size === 0) throw /* plain-error: trimOutputs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: trim output must contain nonempty video and cut-point images')
      }
    }
    return result
  }

  private launch(task: Task, owner: Agent, directory: string, work: (signal: AbortSignal, progress: (stage: Task['stage']) => Promise<void>) => Promise<void>): ScriptCutStarted {
    this.lifecycle.signal.throwIfAborted()
    const controller = new AbortController()
    const jobId = this.ctx.jobs.start({
      kind: 'script-cut', label: task.sourceName, owner: owner.id,
      run: (job: JobHandle) => {
        const done = Promise.resolve().then(async () => {
          const progress = async (stage: Task['stage']): Promise<void> => { controller.signal.throwIfAborted(); task.stage = stage; task.error = ''; await this.save(task); job.updateProgress(stage) }
          try {
            await work(controller.signal, progress)
            return { status: 'completed' as const, result: JSON.stringify({ taskId: task.id, directory, stage: task.stage }) }
          } catch (error: unknown) {
            task.stage = controller.signal.aborted ? 'stopped' : 'failed'
            task.error = error instanceof Error ? error.message : String(error)
            await this.save(task)
            return { status: controller.signal.aborted ? 'killed' as const : 'failed' as const, result: JSON.stringify({ taskId: task.id, error: task.error, currentVersion: task.currentVersion }) }
          } finally { this.live.delete(task.id); this.busy.delete(task.id) }
        }).catch((error: unknown) => ({ status: 'failed' as const, result: `script-cut: unable to persist task outcome: ${error instanceof Error ? error.message : String(error)}` }))
        this.live.set(task.id, { controller, done: done.then(() => undefined), jobId: job.id })
        return { cancel: () => { controller.abort() }, done }
      },
    })
    return {
      taskId: task.id as ScriptCutTaskId, jobId, directory,
      ...(task.candidate === null ? {} : { candidateVersion: task.candidate.version }),
    }
  }

  /**
   * Index the imported source and measure the draft sentences in the background.
   * @param id - task to prepare or retry.
   * @param owner - owning agent.
   * @returns background handle and draft directory.
   */
  async prepare(id: ScriptCutTaskId, owner: Agent): Promise<ScriptCutStarted> {
    return await this.foregroundOperation(() => this.prepareTask(id, owner))
  }

  private async prepareTask(id: ScriptCutTaskId, owner: Agent): Promise<ScriptCutStarted> {
    this.claim(id)
    try {
      const task = await this.load(id, owner.session.id)
      if (task.mode !== 'pick') throw /* plain-error: prepareTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: trim tasks use trim rather than prepare')
      const directory = path.join(this.directory(id), 'draft')
      return this.launch(task, owner, directory, async (signal, progress) => {
        await progress('indexing')
        await this.python('index_source.py', [task.source, ...(this.config.motionOnly ? ['--no-pose'] : [])], signal, directory)
        await progress('timing')
        await this.python('make_vo.py', [directory], signal, directory)
        await progress('selecting')
      })
    } catch (error: unknown) { this.busy.delete(id); throw error }
  }

  /**
   * Render a selected EDL into a fresh candidate without changing the current video.
   * @param id - owning task.
   * @param baseVersion - current version fence.
   * @param beatsJson - sentence selections; task metadata is copied from the base EDL.
   * @param beatId - required when editing an existing version; other sentences must remain equal.
   * @param owner - owning agent.
   * @param observedStates - additional visible states for first-version selection; existing role descriptions remain equal.
   * @returns background handle and isolated candidate directory.
   */
  async render(
    id: ScriptCutTaskId, baseVersion: number, beatsJson: string, beatId: number | undefined, owner: Agent,
    observedStates?: Readonly<Record<string, string>>,
  ): Promise<ScriptCutStarted> {
    return await this.foregroundOperation(() => this.renderTask(id, baseVersion, beatsJson, beatId, owner, observedStates))
  }

  private async renderTask(
    id: ScriptCutTaskId, baseVersion: number, beatsJson: string, beatId: number | undefined, owner: Agent,
    observedStates?: Readonly<Record<string, string>>,
  ): Promise<ScriptCutStarted> {
    this.claim(id)
    let allocated: Task | undefined
    try {
      const task = await this.load(id, owner.session.id)
      if (task.mode !== 'pick') throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: trim tasks use trim rather than render')
      if (baseVersion !== task.currentVersion) throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: the current version changed; reload before modifying')
      const baseDir = baseVersion === 0 ? path.join(this.directory(id), 'draft') : this.versionDirectory(task, baseVersion)
      const base = edlSchema.parse(await readJson(path.join(baseDir, 'edl.json')))
      const edl: Edl = { ...base, beats: json.array(beatSchema).min(1).parse(JSON.parse(beatsJson)) }
      if (observedStates !== undefined) {
        for (const [state, description] of Object.entries(observedStates)) {
          if (base.states[state] !== undefined && base.states[state] !== description) {
            throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: existing product roles cannot be changed by selection')
          }
        }
        edl.states = { ...base.states, ...observedStates }
      }
      for (const beat of edl.beats) {
        if (beat.src === null || beat.core === null || beat.action.trim() === '' || beat.reason.trim() === ''
          || beat.state.trim() === '' || beat.state_after.trim() === '' || beat.support === '') {
          throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: sentence ${beat.id} requires selected ranges, states, action, support and reason`)
        }
        if (beat.core[0] < beat.src[0] || beat.core[1] > beat.src[1]) {
          throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: sentence ${beat.id} source selection must contain the complete action core`)
        }
        if (beat.support !== '清楚' && beat.gap.trim() === '') {
          throw /* plain-error: renderTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: sentence ${beat.id} must disclose unsupported claims or missing material`)
        }
      }
      if (baseVersion !== 0) this.assertSentenceEdit(base, edl, beatId)
      const version = task.nextVersion++
      const directory = path.join(this.directory(id), `v${version}`)
      task.candidate = { version, directory: `v${version}`, baseVersion, ...(beatId === undefined ? {} : { beatId }) }
      task.stage = 'rendering'
      await this.save(task)
      allocated = task
      await mkdir(path.join(directory, 'out'), { recursive: true })
      if (baseVersion !== 0) {
        for (const file of ['vo.mp3', 'vo_raw.mp3', 'vo_timing.json']) await copyFile(path.join(baseDir, 'out', file), path.join(directory, 'out', file))
      }
      await writeJson(path.join(directory, 'edl.json'), edl)
      task.candidate = { version, directory: `v${version}`, baseVersion, ...(beatId === undefined ? {} : { beatId }) }
      await this.save(task)
      return this.launch(task, owner, directory, async (signal, progress) => {
        if (baseVersion === 0) { await progress('timing'); await this.python('make_vo.py', [directory], signal, directory) }
        await progress('rendering'); await this.python('render_cut.py', [directory], signal, directory)
        await progress('checking'); await this.python('selfcheck.py', [directory], signal, directory)
        await this.python('review.py', [directory], signal, directory)
        await progress('reviewing')
      })
    } catch (error: unknown) {
      this.busy.delete(id)
      if (allocated !== undefined) {
        allocated.stage = 'failed'; allocated.error = error instanceof Error ? error.message : String(error)
        await this.save(allocated)
      }
      throw error
    }
  }
  private assertSentenceEdit(base: Edl, next: Edl, beatId: number | undefined): void {
    if (beatId === undefined || !base.beats.some(beat => beat.id === beatId)) throw /* plain-error: assertSentenceEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: an existing version requires a valid beatId')
    if (base.beats.length !== next.beats.length || JSON.stringify({ ...base, beats: [] }) !== JSON.stringify({ ...next, beats: [] })) throw /* plain-error: assertSentenceEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: sentence modification cannot change task settings or split sentences')
    for (const [i, before] of base.beats.entries()) {
      const after = next.beats[i]
      if (after === undefined) throw /* plain-error: assertSentenceEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: selected sentence is missing')
      if (before.id !== after.id || before.text !== after.text || before.pause_after !== after.pause_after || (before.id !== beatId && JSON.stringify(before) !== JSON.stringify(after))) throw /* plain-error: assertSentenceEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: only the selected sentence may change')
    }
  }

  /**
   * Return the task's exact draft or candidate documents and timestamped image paths.
   * @param id - owning task.
   * @param owner - owning session.
   * @param version - published version or candidate; omitted selects the pick draft or the latest trim candidate/result.
   * @returns pick documents and source observations, or trim segments and cut-point images; unrelated fields are empty.
   */
  async inspect(id: ScriptCutTaskId, owner: SessionId, version?: number): Promise<ScriptCutInspection> {
    const task = await this.load(id, owner)
    const inspected = version ?? (task.mode === 'trim' ? (task.candidate?.version ?? task.currentVersion) || undefined : undefined)
    let directory: string
    if (inspected === undefined) directory = path.join(this.directory(id), 'draft')
    else if (task.candidate?.version === inspected) directory = path.join(this.directory(id), `v${inspected}`)
    else directory = this.versionDirectory(task, inspected)
    if (task.mode === 'trim') {
      const result = await this.trimOutputs(task, directory)
      return { mode: 'trim', directory, segmentsJson: JSON.stringify(result), edlJson: '', timingJson: '', selfcheckJson: '', shotlog: '', catalog: [], checkImages: Object.values(result.variants).map(variant => path.join(directory, 'out', variant.sheet)) }
    }
    const index = path.join(path.dirname(task.source), `${path.parse(task.source).name}.index`)
    const catalog = (await readdir(index)).filter(name => /^动作目录_.*\.jpg$/u.test(name)).sort().map(name => path.join(index, name))
    const outputs = await readdir(path.join(directory, 'out'))
    const shotlogPath = path.join(index, '场记.md')
    let shotlog = ''
    try { shotlog = await readFile(shotlogPath, 'utf8') } catch (error: unknown) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    const edl = edlSchema.parse(await readJson(path.join(directory, 'edl.json')))
    const selfcheckJson = outputs.includes('selfcheck.json') ? JSON.stringify(checkSchema.parse(await readJson(path.join(directory, 'out/selfcheck.json')))) : ''
    return { mode: 'pick', segmentsJson: '', directory, edlJson: JSON.stringify(edl), timingJson: await readFile(path.join(directory, 'out/vo_timing.json'), 'utf8'), selfcheckJson, shotlog, catalog, checkImages: outputs.filter(name => /^自检_.*\.jpg$/u.test(name)).map(name => path.join(directory, 'out', name)) }
  }

  /**
   * Generate a timestamped filmstrip through the trusted calculator without a shell command.
   * @param id - task whose imported source is inspected.
   * @param start - source interval start in seconds.
   * @param end - source interval end in seconds.
   * @param owner - owning session.
   * @param signal - cancellation while extracting images.
   * @returns the generated image path for read_image.
   */
  async timeline(id: ScriptCutTaskId, start: number, end: number, owner: SessionId, signal: AbortSignal): Promise<string> {
    return await this.foregroundOperation(() =>
      this.createTimeline(id, start, end, owner, AbortSignal.any([signal, this.lifecycle.signal])))
  }

  private async createTimeline(id: ScriptCutTaskId, start: number, end: number, owner: SessionId, signal: AbortSignal): Promise<string> {
    this.claim(id)
    try {
      const task = await this.load(id, owner)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw /* plain-error: createTimeline throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: timeline requires an increasing nonnegative interval')
      const directory = path.join(this.directory(id), 'observations')
      await mkdir(directory, { recursive: true })
      const image = path.join(directory, `${randomUUID()}.jpg`)
      await this.python('timeline_view.py', [task.source, String(start), String(end), '-o', image], signal, directory)
      return image
    } finally { this.busy.delete(id) }
  }

  /**
   * Save model-authored source observations in the imported source's index.
   * @param id - task whose persistent source owns the shot log.
   * @param markdown - timestamped actions and explicitly missing material.
   * @param owner - owning session.
   * @returns the saved shot-log path.
   */
  async writeShotlog(id: ScriptCutTaskId, markdown: string, owner: SessionId): Promise<string> {
    return await this.foregroundOperation(() => this.saveShotlog(id, markdown, owner))
  }

  private async saveShotlog(id: ScriptCutTaskId, markdown: string, owner: SessionId): Promise<string> {
    this.claim(id)
    try {
      const task = await this.load(id, owner)
      if (markdown.trim() === '') throw /* plain-error: saveShotlog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: shotlog must contain timestamped observations')
      const index = path.join(path.dirname(task.source), `${path.parse(task.source).name}.index`)
      const relative = path.relative(this.root, index)
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw /* plain-error: saveShotlog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: source index is outside task storage')
      await mkdir(index, { recursive: true })
      const file = path.join(index, '场记.md')
      await writeFile(file, `${markdown.trim()}\n`, 'utf8')
      return file
    } finally { this.busy.delete(id) }
  }
  private versionDirectory(task: Task, version: number): string {
    const entry = task.versions.find(item => item.version === version)
    if (entry === undefined || entry.directory !== `v${version}`) throw /* plain-error: versionDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: version is not published')
    return path.join(this.directory(task.id), entry.directory)
  }

  /**
   * Publish a machine-checked candidate after visual review of its available check images.
   * @param id - owning task.
   * @param version - candidate version actually inspected by the model.
   * @param review - findings from trim cut-point images, or pick sentence images and multi-sentence cut-point images;
   *   every sentence with a must-fix keyword timing in `selfcheck.json` needs its own `#N 不修：<reason>` line.
   * @param owner - owning session.
   * @returns the newly published review data.
   * @throws when output files or visual review are missing, or a pick must-fix timing lacks its explanation; the candidate stays in review.
   */
  async publish(id: ScriptCutTaskId, version: number, review: string, owner: SessionId): Promise<ScriptCutView> {
    return await this.foregroundOperation(() => this.publishCandidate(id, version, review, owner))
  }

  private async publishCandidate(id: ScriptCutTaskId, version: number, review: string, owner: SessionId): Promise<ScriptCutView> {
    this.claim(id)
    try {
      const task = await this.load(id, owner)
      const candidate = task.candidate
      if (task.stage !== 'reviewing' || candidate === null || review.trim() === '') throw /* plain-error: publishCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: candidate must pass checks and receive a visual review before publication')
      if (candidate.version !== version || candidate.directory !== `v${version}`) throw /* plain-error: publishCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: the reviewed candidate changed; inspect the latest candidate before publication')
      if (task.currentVersion !== candidate.baseVersion) throw /* plain-error: publishCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: current version changed during review')
      const directory = path.join(this.directory(id), candidate.directory)
      if (task.mode === 'trim') {
        await this.trimOutputs(task, directory)
      } else {
        const check = checkSchema.parse(await readJson(path.join(directory, 'out/selfcheck.json')))
        if (!check.pass) throw /* plain-error: publishCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: candidate has failed checks')
        const unexplained = check.sync.filter(item => item.must && !new RegExp(`#${item.beat}\\s*不修[:：]\\s*\\S`, 'u').test(review))
        if (unexplained.length > 0) {
          const detail = unexplained.map(item => `#${item.beat}「${item.word}」picture ${item.delta > 0 ? 'late' : 'early'} ${Math.abs(item.delta).toFixed(2)}s (move src ${item.shift > 0 ? 'later' : 'earlier'} ${Math.abs(item.shift).toFixed(2)}s)`).join('; ')
          const lines = [...new Set(unexplained.map(item => `#${item.beat} 不修：<reason>`))].join(' / ')
          throw /* plain-error: publishCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`script-cut: keyword timing must be fixed before publication: ${detail}. Move src or use extend and render again; if the action core or material prevents it, add review lines ${lines}`)
        }
        const edl = edlSchema.parse(await readJson(path.join(directory, 'edl.json')))
        for (const file of ['参考剪辑_无字幕.mp4', '样片_配音字幕.mp4', 'cut_report.json', '自检_逐句.jpg']) await stat(path.join(directory, 'out', file))
        if (edl.beats.length > 1) await stat(path.join(directory, 'out/自检_切点.jpg'))
      }
      task.versions.push({ version: candidate.version, directory: candidate.directory, review, createdAt: new Date().toISOString() })
      task.currentVersion = candidate.version; task.candidate = null; task.stage = 'ready'; task.error = ''
      await this.save(task)
      return await this.view(id, owner)
    } finally { this.busy.delete(id) }
  }

  /**
   * Restore a published version by moving the current pointer; no version files are overwritten.
   * @param id - owning task.
   * @param version - published target.
   * @param baseVersion - current version fence.
   * @param owner - owning session.
   * @returns restored review data.
   */
  async restore(id: ScriptCutTaskId, version: number, baseVersion: number, owner: SessionId): Promise<ScriptCutView> {
    return await this.foregroundOperation(() => this.restoreVersion(id, version, baseVersion, owner))
  }

  private async restoreVersion(id: ScriptCutTaskId, version: number, baseVersion: number, owner: SessionId): Promise<ScriptCutView> {
    this.claim(id)
    try {
      const task = await this.load(id, owner)
      if (task.currentVersion !== baseVersion) throw /* plain-error: restoreVersion throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: current version changed; reload before restoring')
      this.versionDirectory(task, version)
      task.currentVersion = version; task.stage = 'ready'; task.candidate = null; task.error = ''
      await this.save(task)
      return await this.view(id, owner)
    } finally { this.busy.delete(id) }
  }

  /**
   * Stop a task's calculation and wait for managed subprocess cleanup.
   * @param id - task to stop.
   * @param owner - owning session.
   * @returns resolves after cleanup; published video is retained.
   */
  async stop(id: ScriptCutTaskId, owner: SessionId): Promise<void> {
    const task = await this.load(id, owner)
    const running = this.live.get(id)
    if (running !== undefined) { running.controller.abort(); await running.done }
    else if (task.stage !== 'ready') {
      this.claim(id)
      try { task.stage = 'stopped'; task.error = ''; await this.save(task) }
      finally { this.busy.delete(id) }
    }
  }

  /**
   * List the local operator's reusable sources; review access remains session-owned.
   * @param owner - session allowed to reopen its own results.
   * @returns newest source summaries with creation time and owning session, capped by recentLimit.
   */
  async recent(owner: SessionId): Promise<ScriptCutRecent[]> {
    await this.ready
    const tasks: Task[] = []
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/u.test(entry.name)) continue
      try { await stat(path.join(this.root, entry.name, 'task.json')) } catch (error: unknown) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
        throw error
      }
      const task = taskSchema.parse(await readJson(path.join(this.root, entry.name, 'task.json')))
      tasks.push(task)
    }
    const seen = new Set<string>()
    return tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((task) => {
      if (seen.has(task.source)) return false
      seen.add(task.source); return true
    }).slice(0, this.config.recentLimit).map(task => ({
      id: task.id as ScriptCutTaskId, sourceName: task.sourceName, script: task.script,
      currentVersion: task.currentVersion, stage: task.stage, canReview: task.sessionId === owner,
      createdAt: task.createdAt, sessionId: task.sessionId,
    }))
  }

  /**
   * Read published review data and task progress without changing version selection.
   * @param id - owning task.
   * @param owner - owning session.
   * @param version - optional published comparison version.
   * @returns progress, available versions and media routes with pick sentences or trim variants and removed intervals.
   */
  async view(id: ScriptCutTaskId, owner: SessionId, version?: number): Promise<ScriptCutView> {
    const task = await this.load(id, owner)
    const selected = version ?? task.currentVersion
    const directory = selected === 0 ? undefined : this.versionDirectory(task, selected)
    const pickDirectory = task.mode === 'pick' ? directory : undefined
    const edl = pickDirectory === undefined ? undefined : edlSchema.parse(await readJson(path.join(pickDirectory, 'edl.json')))
    const report = pickDirectory === undefined ? [] : reportSchema.parse(await readJson(path.join(pickDirectory, 'out/cut_report.json')))
    const check = pickDirectory === undefined ? undefined : checkSchema.parse(await readJson(path.join(pickDirectory, 'out/selfcheck.json')))
    const href = (asset: string): string => `api/script-cut?${new URLSearchParams({ task: id, session: owner, version: String(selected), asset })}`
    const trimmed = task.mode === 'trim' && directory !== undefined ? await this.trimOutputs(task, directory) : undefined
    const trim = trimmed === undefined ? null : {
      duration: trimmed.duration, transcriptionAvailable: trimmed.transcript !== null,
      retake: trimmed.params.retake, retakes: trimmed.retakes,
      variants: Object.entries(trimmed.variants).map(([name, variant]) => {
        const video = `${href('trim-video')}&${new URLSearchParams({ variant: name })}`
        return {
          id: name, label: name, keep: variant.keep, video, download: `${video}&download`,
          checkImage: `${href('trim-sheet')}&${new URLSearchParams({ variant: name })}`,
          segments: variant.segments, cuts: variant.cuts, length: variant.length, rendered: variant.rendered,
        }
      }),
    }
    return {
      id, mode: task.mode, trim, sourceName: task.sourceName, source: task.source,
      script: task.script, stage: task.stage, error: task.error,
      jobId: this.live.get(id)?.jobId ?? null,
      currentVersion: task.currentVersion, selectedVersion: selected,
      versions: task.versions.map(({ version: v, createdAt, review }) => ({ version: v, createdAt, review })),
      beats: report.map(beat => ({
        ...beat, alt: edl?.beats.find(b => b.id === beat.id)?.alt ?? [],
        sync: (check?.sync ?? []).filter(item => item.beat === beat.id).map(({ word, delta, must }) => ({ word, delta, must })),
      })),
      checks: check?.items ?? [],
      media: task.mode === 'trim'
        ? { cut: trim?.variants[0]?.video ?? '', voice: '', sample: '', source: href('source'), reference: trim?.variants[0]?.download ?? '', report: `${href('report')}&download`, edl: '' }
        : { cut: href('reference'), voice: href('voice'), sample: `${href('sample')}&download`, source: href('source'), reference: `${href('reference')}&download`, report: `${href('report')}&download`, edl: `${href('edl')}&download` },
    }
  }

  private async fetch(request: Request): Promise<Response> {
    try {
      const query = new URL(request.url).searchParams
      const session = query.get('session') as SessionId | null
      if (session === null || session === '') throw /* plain-error: fetch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: session is required')
      const id = query.get('task') as ScriptCutTaskId | null
      if (id === null) return Response.json(await this.recent(session))
      const version = query.has('version') ? Number(query.get('version')) : undefined
      const asset = query.get('asset')
      if (asset === null) return Response.json(await this.view(id, session, version))
      const task = await this.load(id, session)
      const directory = this.versionDirectory(task, version ?? task.currentVersion)
      if (task.mode === 'trim') {
        const result = await this.trimOutputs(task, directory)
        if (asset === 'source') return await mediaResponse(request, task.source, path.extname(task.source).toLowerCase() === '.mov' ? 'video/quicktime' : 'video/mp4')
        if (asset === 'report') return await mediaResponse(request, path.join(directory, 'out/segments.json'), 'application/json')
        const name = query.get('variant') ?? '去停顿'
        if (name !== '去停顿' && name !== '去停顿_留第一遍') throw /* plain-error: fetch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: unsupported trim variant')
        const variant = result.variants[name]
        if (variant === undefined || !['trim-video', 'trim-sheet'].includes(asset)) throw /* plain-error: fetch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: unsupported trim asset')
        return await mediaResponse(request, path.join(directory, 'out', asset === 'trim-video' ? variant.file : variant.sheet), asset === 'trim-video' ? 'video/mp4' : 'image/jpeg')
      }
      const files: Record<string, readonly [string, string]> = {
        sample: [path.join(directory, 'out/样片_配音字幕.mp4'), 'video/mp4'], voice: [path.join(directory, 'out/vo.mp3'), 'audio/mpeg'], source: [path.join(directory, 'out/原片代理.mp4'), 'video/mp4'],
        reference: [path.join(directory, 'out/参考剪辑_无字幕.mp4'), 'video/mp4'], report: [path.join(directory, 'out/cut_report.json'), 'application/json'], edl: [path.join(directory, 'edl.json'), 'application/json'],
      }
      const file = files[asset]
      if (file === undefined) throw /* plain-error: fetch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('script-cut: unsupported asset')
      return await mediaResponse(request, file[0], file[1])
    } catch (error: unknown) {
      return new Response(error instanceof Error ? error.message : String(error), { status: 400 })
    }
  }
}
