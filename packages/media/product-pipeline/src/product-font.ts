/**
 * Packaged Source Han Sans CN faces for product-set text.
 *
 * sharp's librsvg build does not apply SVG `@font-face` `src`. A
 * `FONTCONFIG_FILE` set after fontconfig has initialized does not replace that
 * configuration, and setting it in this process would also change later text
 * drawn here. Text is rasterized in a child process. This process writes the
 * child's configuration into a private temporary directory, renames it into
 * place, then starts the child with that file already in the environment.
 * The file lists only the packaged faces. The parent environment is unchanged.
 * An idle child does not keep this process running. `closeProductFonts`
 * removes the directory after the child exits. Process exit and a stop signal
 * remove a directory that is still present. A killed process leaves its
 * directory behind, so each new directory carries its creating process id and
 * the next process removes directories whose process id is gone.
 * @module @deepseek-ai/dsh-product-pipeline/product-font
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface, type Interface } from 'node:readline'
import { fileURLToPath } from 'node:url'

/** CSS family name of the packaged Source Han Sans CN faces. */
export const PRODUCT_FONT_FAMILY = 'Source Han Sans CN'

/** Quoted CSS `font-family` for SVG presentation attributes. */
export const PRODUCT_FONT_STACK = `'${PRODUCT_FONT_FAMILY}'`

/**
 * A local font-resource failure. Paid and composite retries stop on it, and
 * the images batch does not start another page after the first one.
 *
 * `deterministic` is true: repeating the same call cannot succeed until the
 * missing face or unwritable directory is fixed.
 */
export class ProductFontError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** True when the same call cannot succeed until the missing face or directory is fixed. */
  readonly deterministic = true

  /**
   * @param message - operator-facing reason.
   */
  constructor(message: string) {
    super(message)
    this.name = 'ProductFontError'
  }
}

const FONT_FILES = [
  'SourceHanSansCN-Light.otf',
  'SourceHanSansCN-Regular.otf',
  'SourceHanSansCN-Medium.otf',
  'SourceHanSansCN-Bold.otf',
] as const

/** Package root for source (`src/`) and the bundled runtime (`lib/`). */
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))

const packagedFontFiles: readonly string[] = FONT_FILES.map(name => path.join(PACKAGE_ROOT, 'fonts', name))

const RENDERER_SOURCE = [
  "import sharp from 'sharp'",
  "import { createInterface } from 'node:readline'",
  'process.stdout.write("ready\\n")',
  'const lines = createInterface({ input: process.stdin })',
  'for await (const line of lines) {',
  '  let body',
  '  try {',
  '    const request = JSON.parse(line)',
  '    const png = await sharp(Buffer.from(request.svg, "utf8")).png().toBuffer()',
  '    body = { png: png.toString("base64") }',
  '  } catch (error) {',
  '    body = { error: error instanceof Error ? error.message : String(error) }',
  '  }',
  '  process.stdout.write(`${JSON.stringify(body)}\\n`)',
  '}',
].join('\n')

interface Renderer {
  readonly directory: string
  readonly child: ChildProcessWithoutNullStreams
  readonly lines: Interface
  stderr: string
  closed: boolean
}

interface RenderJob {
  readonly svg: string
  settled: boolean
  readonly resolve: (line: string) => void
  readonly reject: (error: ProductFontError) => void
}

let renderer: Renderer | undefined
let starting: Renderer | undefined
let opening: Promise<Renderer> | undefined
let jobs: RenderJob[] = []
let inflight = false

/** Escape a path placed in the fontconfig XML. */
function xmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function errorText(error: unknown): string {
  /* v8 ignore next -- filesystem and child-process failures are Error instances */
  if (!(error instanceof Error)) return String(error)
  return error.message
}

function failJobs(message: string): void {
  const pending = jobs
  jobs = []
  inflight = false
  const error = new ProductFontError(message)
  for (const job of pending) {
    /* v8 ignore start -- close during an in-flight render rejects that render */
    if (job.settled) continue
    job.settled = true
    job.reject(error)
    /* v8 ignore stop */
  }
}

interface PipeHandle {
  ref: () => void
  unref: () => void
}

function pipeHandle(stream: object): PipeHandle {
  return stream as PipeHandle
}

/** Keep or release the renderer child in this process's event-loop count. */
function holdRenderer(current: Renderer, held: boolean): void {
  if (held) current.child.ref()
  else current.child.unref()
  for (const stream of [current.child.stdin, current.child.stdout, current.child.stderr]) {
    const handle = pipeHandle(stream)
    if (held) handle.ref()
    else handle.unref()
  }
}

function childExited(child: ChildProcessWithoutNullStreams): Promise<void> {
  /* v8 ignore next -- a child that has already exited does not need another wait */
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    child.once('exit', () => { resolve() })
  })
}

/**
 * Stop this process's renderer child and remove its private directory.
 *
 * The promise resolves after the child has exited and the directory is gone.
 * A later render creates another directory and another child.
 * @returns nothing after the child has exited.
 */
export async function closeProductFonts(): Promise<void> {
  const current = renderer ?? starting
  renderer = undefined
  starting = undefined
  opening = undefined
  failJobs('product-pipeline: font renderer closed')
  if (current === undefined) return
  current.closed = true
  current.lines.close()
  holdRenderer(current, true)
  const exited = childExited(current.child)
  current.child.kill()
  await exited
  rmSync(current.directory, { recursive: true, force: true })
}

/* v8 ignore start -- exit and stop-signal cleanup run after the coverage dump */
function discardRenderer(reason: string): void {
  const current = renderer ?? starting
  renderer = undefined
  starting = undefined
  opening = undefined
  failJobs(reason)
  if (current === undefined) return
  current.closed = true
  try {
    current.child.kill()
  } catch (error: unknown) {
    // The child can already be gone.
    void error
  }
  try {
    rmSync(current.directory, { recursive: true, force: true })
  } catch (error: unknown) {
    // A child can still hold the directory.
    void error
  }
}

process.on('exit', () => {
  discardRenderer('product-pipeline: font renderer closed')
})
let signalStop = false
const stopListeners = new Map<NodeJS.Signals, () => void>()
function discardOnSignal(signal: NodeJS.Signals): void {
  if (signalStop) return
  signalStop = true
  discardRenderer('product-pipeline: font renderer closed')
  const listener = stopListeners.get(signal)
  if (process.listenerCount(signal) === 1 && listener !== undefined) {
    process.removeListener(signal, listener)
    process.kill(process.pid, signal)
    return
  }
  signalStop = false
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  const listener = (): void => { discardOnSignal(signal) }
  stopListeners.set(signal, listener)
  try {
    process.on(signal, listener)
  } catch (error: unknown) {
    // This platform does not deliver the signal.
    void error
  }
}
/* v8 ignore stop */

/** Prefix of a process's private fontconfig directory. */
const DIRECTORY_PREFIX = 'dsh-product-font-'

/** A private directory name, which starts with the id of the process that created it. */
const OWNED_DIRECTORY = new RegExp(`^${DIRECTORY_PREFIX}(\\d+)-`)

/**
 * True when no process answers to `pid`.
 *
 * `EPERM` means the process exists under another user, and an out-of-range pid
 * is rejected by the argument check rather than by the probe.
 * @param pid - process id read from a private directory name.
 */
function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

/**
 * Remove the private directories left by processes that were killed before
 * their own cleanup ran, keeping directories still owned by a live process.
 * @param parentDirectory - directory that holds the private directories.
 */
function removeOrphanedDirectories(parentDirectory: string): void {
  for (const name of readdirSync(parentDirectory)) {
    const match = OWNED_DIRECTORY.exec(name)
    if (match === null) continue
    if (!processGone(Number(match[1]))) continue
    try {
      rmSync(path.join(parentDirectory, name), { recursive: true, force: true })
    } catch (error: unknown) {
      /* v8 ignore start -- a renderer child that outlived its parent can still hold the directory */
      void error
      /* v8 ignore stop */
    }
  }
}

function writeFontConfig(fontPaths: readonly string[], parentDirectory: string): { directory: string; conf: string } {
  let directory: string | undefined
  try {
    removeOrphanedDirectories(parentDirectory)
    directory = mkdtempSync(path.join(parentDirectory, `${DIRECTORY_PREFIX}${process.pid}-`))
    const directories = [...new Set(fontPaths.map(file => path.dirname(file).replaceAll('\\', '/')))]
    const conf = path.join(directory, 'fonts.conf')
    const partial = path.join(directory, 'fonts.conf.partial')
    writeFileSync(partial, [
      '<?xml version="1.0"?>',
      '<fontconfig>',
      ...directories.map(dir => `  <dir>${xmlText(dir)}</dir>`),
      `  <cachedir>${xmlText(directory.replaceAll('\\', '/'))}</cachedir>`,
      '</fontconfig>',
      '',
    ].join('\n'))
    renameSync(partial, conf)
    return { directory, conf }
  } catch (error: unknown) {
    /* v8 ignore next -- a write that fails after mkdtemp removes that directory */
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
    throw new ProductFontError(`product-pipeline: font config directory is not writable: ${errorText(error)}`)
  }
}

function onResponse(line: string): void {
  inflight = false
  const job = jobs.shift()
  /* v8 ignore next -- a renderer line always answers one queued render */
  if (job === undefined || job.settled) return
  job.settled = true
  job.resolve(line)
  const current = renderer
  /* v8 ignore next -- the live renderer pumps the next queued render */
  if (current === undefined || current.child.exitCode !== null) return
  if (!pump(current)) holdRenderer(current, false)
}

function pump(current: Renderer): boolean {
  if (inflight) return true
  const job = jobs[0]
  if (job === undefined) return false
  /* v8 ignore next 3 -- a closed renderer rejects queued renders instead of writing */
  if (current.closed || current.child.exitCode !== null) {
    failJobs('product-pipeline: font renderer exited')
    return true
  }
  holdRenderer(current, true)
  inflight = true
  current.child.stdin.write(`${JSON.stringify({ svg: job.svg })}\n`, (error: Error | null | undefined) => {
    /* v8 ignore start -- a failed stdin write rejects the render; the pipe stays open in tests */
    if (error != null) {
      inflight = false
      if (jobs[0] === job) jobs.shift()
      if (!job.settled) {
        job.settled = true
        job.reject(new ProductFontError(`product-pipeline: font renderer failed: ${errorText(error)}`))
      }
      pump(current)
    }
    /* v8 ignore stop */
  })
  return true
}

function requestLine(current: Renderer, svg: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const job: RenderJob = { svg, settled: false, resolve, reject }
    jobs.push(job)
    pump(current)
  })
}

function openRenderer(conf: string, directory: string): Promise<Renderer> {
  const env: NodeJS.ProcessEnv = { ...process.env, FONTCONFIG_FILE: conf }
  delete env.FONTCONFIG_PATH
  const child = spawn(process.execPath, ['--input-type=module', '--eval', RENDERER_SOURCE], {
    cwd: PACKAGE_ROOT,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout })
  const created: Renderer = { directory, child, lines, stderr: '', closed: false }
  starting = created
  child.stderr.setEncoding('utf8')
  /* v8 ignore start -- stderr is reported only when the child fails to become ready */
  child.stderr.on('data', (chunk: string) => {
    created.stderr = `${created.stderr}${chunk}`.slice(-4000)
  })
  /* v8 ignore stop */
  return new Promise((resolve, reject) => {
    let settled = false
    /* v8 ignore start -- the child is killed if it errors or exits before ready */
    const fail = (message: string): void => {
      if (settled) return
      settled = true
      created.closed = true
      if (starting === created) starting = undefined
      if (renderer === created) renderer = undefined
      reject(new ProductFontError(message))
    }
    child.once('error', (error) => { fail(`product-pipeline: font renderer failed to start: ${errorText(error)}`) })
    child.once('exit', (code) => {
      if (!settled) {
        fail(`product-pipeline: font renderer exited before ready (${code ?? 'null'}): ${created.stderr}`)
        return
      }
      failJobs(`product-pipeline: font renderer exited (${code ?? 'null'}): ${created.stderr}`)
    })
    /* v8 ignore stop */
    lines.once('line', (line) => {
      /* v8 ignore next -- close during startup leaves the ready line unread */
      if (settled || created.closed) return
      /* v8 ignore next 4 -- a non-ready first line is a failed start */
      if (line !== 'ready') {
        child.kill()
        fail(`product-pipeline: font renderer failed to start: ${line} ${created.stderr}`)
        return
      }
      lines.on('line', onResponse)
      starting = undefined
      renderer = created
      settled = true
      holdRenderer(created, false)
      resolve(created)
    })
  })
}

async function acquireRenderer(fontPaths: readonly string[], parentDirectory: string): Promise<Renderer> {
  for (const file of fontPaths) {
    if (!existsSync(file)) throw new ProductFontError(`product-pipeline: bundled font is missing: ${file}`)
  }
  if (renderer !== undefined && renderer.child.exitCode === null) return renderer
  /* v8 ignore next 4 -- a renderer that exits between calls is discarded */
  if (renderer !== undefined) {
    const dead = renderer
    renderer = undefined
    rmSync(dead.directory, { recursive: true, force: true })
  }
  if (opening !== undefined) return opening
  const written = writeFontConfig(fontPaths, parentDirectory)
  const pending = openRenderer(written.conf, written.directory)
  opening = pending
  try {
    return await pending
  } catch (error: unknown) {
    /* v8 ignore start -- a renderer that fails to start removes its private directory */
    rmSync(written.directory, { recursive: true, force: true })
    throw error
    /* v8 ignore stop */
  } finally {
    /* v8 ignore next -- closeProductFonts can clear this promise before it settles */
    if (opening === pending) opening = undefined
  }
}

/**
 * Check the packaged faces and start this process's renderer.
 *
 * The private directory and child belong to this process. The configuration
 * file is renamed into place before the child is spawned. A second call reuses
 * a live child. Once that child is ready it does not keep this process running
 * until a page is drawn. `parentDirectory` is where the private directory is created.
 * Creating it first removes an orphaned private directory from that parent.
 * @param fontPaths - face files. Omission checks the packaged Light, Regular, Medium, and Bold faces.
 * @param parentDirectory - parent of the private directory. Omission uses the system temp directory.
 */
export async function prepareProductFonts(
  fontPaths: readonly string[] = packagedFontFiles,
  parentDirectory: string = tmpdir(),
): Promise<void> {
  await acquireRenderer(fontPaths, parentDirectory)
}

function pngFromResponse(parsed: unknown): Buffer {
  if (typeof parsed === 'object' && parsed !== null && 'png' in parsed && typeof parsed.png === 'string') {
    return Buffer.from(parsed.png, 'base64')
  }
  /* v8 ignore start -- the renderer child returns either png or error */
  const reason = typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string'
    ? parsed.error
    : 'font renderer returned no image'
  /* v8 ignore stop */
  throw new ProductFontError(`product-pipeline: SVG text render failed: ${reason}`)
}

/**
 * Rasterize an SVG with the packaged Source Han Sans CN faces.
 *
 * Weight 300 selects Light, 400 or `normal` Regular, 500 Medium, and 700 or
 * `bold` Bold. The renderer child does not load host font files.
 * @param svg - SVG document.
 * @param fontPaths - face files. Omission loads the packaged Light, Regular, Medium, and Bold faces.
 * @returns PNG bytes at the SVG pixel size.
 */
export async function renderProductSvg(
  svg: string | Buffer,
  fontPaths: readonly string[] = packagedFontFiles,
): Promise<Buffer> {
  const current = await acquireRenderer(fontPaths, tmpdir())
  const source = typeof svg === 'string' ? svg : svg.toString('utf8')
  let parsed: unknown
  /* v8 ignore start -- requestLine rejects with ProductFontError; the child writes JSON */
  try {
    parsed = JSON.parse(await requestLine(current, source))
  } catch (error: unknown) {
    if (error instanceof ProductFontError) throw error
    throw new ProductFontError(`product-pipeline: SVG text render failed: ${errorText(error)}`)
  }
  /* v8 ignore stop */
  return pngFromResponse(parsed)
}
