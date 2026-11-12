import { type ChildProcess, type ChildProcessByStdio, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { applyBrandMark } from '../src/layouts.ts'
import { closeProductFonts, prepareProductFonts, PRODUCT_FONT_FAMILY, renderProductSvg } from '../src/product-font.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const roots: string[] = []

afterEach(async () => {
  await closeProductFonts()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const sample = '好看好玩又好用 Aa 0123'

function textSvg(weight: number | string): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="120">' +
    '<rect width="900" height="120" fill="white"/>' +
    `<text x="10" y="80" font-family="'${PRODUCT_FONT_FAMILY}'" font-weight="${weight}" font-size="64" fill="black">${sample}</text>` +
    '</svg>'
}

function familySvg(family: string): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80">' +
    '<rect width="320" height="80" fill="white"/>' +
    `<text x="8" y="56" font-family="${family}" font-size="48" fill="black">好Aa</text>` +
    '</svg>'
}

async function hasDarkPixel(png: Buffer): Promise<boolean> {
  const pixels = await sharp(png).removeAlpha().raw().toBuffer()
  return [...pixels].some(channel => channel < 40)
}

function renderDetached(svg: string, env: NodeJS.ProcessEnv): Promise<Buffer> {
  const child = spawn(process.execPath, ['--input-type=module', '--eval', [
    "import sharp from 'sharp'",
    'const png = await sharp(Buffer.from(process.env.DSH_SVG ?? "", "utf8")).png().toBuffer()',
    'process.stdout.write(png)',
  ].join('\n')], {
    cwd: packageRoot,
    env: { ...env, DSH_SVG: svg },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  return collectPng(child)
}

function collectPng(child: ChildProcessByStdio<null, Readable, Readable>): Promise<Buffer> {
  const out: Buffer[] = []
  const err: Buffer[] = []
  child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
  child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve(Buffer.concat(out))
      else reject(new Error(`detached render exited ${code ?? 'null'}: ${Buffer.concat(err).toString('utf8')}`))
    })
  })
}

it('rasterizes packaged Source Han Sans weights and rejects a missing face', async () => {
  const [regular, concurrent] = await Promise.all([
    renderProductSvg(textSvg(400)),
    renderProductSvg(textSvg(400)),
  ])
  const fromBuffer = await renderProductSvg(Buffer.from(textSvg(400)))
  expect(Buffer.compare(regular, concurrent)).toBe(0)
  expect(Buffer.compare(regular, fromBuffer)).toBe(0)
  expect(await sharp(regular).metadata()).toMatchObject({ width: 900, height: 120, format: 'png' })
  expect(await hasDarkPixel(regular)).toBe(true)
  for (const weight of [300, 500, 700, 'bold']) {
    expect(Buffer.compare(regular, await renderProductSvg(textSvg(weight)))).not.toBe(0)
  }
  await expect(renderProductSvg(textSvg(400), ['/definitely/missing-source-han.otf'])).rejects.toMatchObject({
    name: 'ProductFontError',
    deterministic: true,
  })
  await expect(renderProductSvg('<not-svg>')).rejects.toThrow('SVG text render failed')
})

it('keeps scarf overlay text on Source Han Sans and stamps a text brand mark', async () => {
  const templateRoot = fileURLToPath(new URL('../templates/scarf-universal-v1/', import.meta.url))
  const overlays = (await readdir(templateRoot)).filter(name => name.startsWith('overlay-') && name.endsWith('.svg'))
  expect(overlays.length).toBeGreaterThan(0)
  for (const name of overlays) {
    const svg = await readFile(join(templateRoot, name), 'utf8')
    expect(svg).toContain(`font-family="'${PRODUCT_FONT_FAMILY}'"`)
    expect(svg).not.toContain('Microsoft YaHei')
    const png = await renderProductSvg(svg)
    const meta = await sharp(png).metadata()
    expect(meta.width).toBe(790)
    expect(meta.height).toBeGreaterThan(0)
  }
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-font-'))
  roots.push(root)
  const file = join(root, 'page.jpg')
  await sharp({ create: { width: 400, height: 160, channels: 3, background: '#ffffff' } }).jpeg().toFile(file)
  await applyBrandMark(file, { slots: ['01'], text: 'SHOMARNE 型麦', color: '#111111', fontSize: 28 }, root)
  const band = await sharp(file).extract({ left: 30, top: 8, width: 280, height: 36 }).raw().toBuffer()
  expect([...band].some(channel => channel < 80)).toBe(true)
})

it('gives each process a private fontconfig directory and rejects an unwritable parent', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-product-font-parent-'))
  roots.push(parent)
  const fontconfigBefore = process.env.FONTCONFIG_FILE
  await prepareProductFonts(undefined, parent)
  expect(process.env.FONTCONFIG_FILE).toBe(fontconfigBefore)
  const first = (await readdir(parent)).filter(name => name.startsWith('dsh-product-font-'))
  expect(first).toHaveLength(1)
  const confPath = join(parent, first[0] ?? '', 'fonts.conf')
  const conf = await readFile(confPath, 'utf8')
  expect(conf).toContain('</fontconfig>')
  expect(conf).toContain(first[0] ?? '')
  expect(conf).not.toContain('/usr/share/fonts')
  expect(existsSync(join(parent, first[0] ?? '', 'fonts.conf.partial'))).toBe(false)
  await prepareProductFonts(undefined, parent)
  expect(await readdir(parent)).toEqual(first)
  await closeProductFonts()
  expect(await readdir(parent)).toEqual([])

  const shared = await mkdtemp(join(tmpdir(), 'dsh-product-font-shared-'))
  roots.push(shared)
  const probes = [spawnProbe(shared), spawnProbe(shared)]
  try {
    const names = await waitForPrivateConfigs(shared)
    expect(names).toHaveLength(2)
    expect(new Set(names).size).toBe(2)
    for (const name of names) expect(name.startsWith('dsh-product-font-')).toBe(true)
    const texts = await Promise.all(names.map(name => readFile(join(shared, name, 'fonts.conf'), 'utf8')))
    expect(new Set(texts).size).toBe(2)
    for (const text of texts) {
      expect(text).toContain('</fontconfig>')
      expect(text).not.toContain('/usr/share/fonts')
      expect(text).not.toContain('dsh-product-pipeline-fontconfig')
    }
  } finally {
    for (const probe of probes) probe.stdin.end('done\n')
    await Promise.all(probes.map(probe => exited(probe)))
  }
  expect(await readdir(shared)).toEqual([])

  const blocked = join(parent, 'not-a-directory')
  await writeFile(blocked, 'x')
  await expect(prepareProductFonts(undefined, blocked)).rejects.toThrow('font config directory is not writable')
})

function hostFontEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.FONTCONFIG_FILE
  delete env.FONTCONFIG_PATH
  return env
}

it('does not fall back to host fonts or leak fontconfig into this process', async () => {
  const dejaVu = familySvg("'DejaVu Sans'")
  const sourceHan = familySvg(`'${PRODUCT_FONT_FAMILY}'`)
  const fontconfigBefore = process.env.FONTCONFIG_FILE
  // Product text first, in a process whose fontconfig is not initialized yet.
  // A later in-process SVG and a grandchild must still see the original environment.
  const productFirst = await renderProductFirst(dejaVu, hostFontEnv())
  expect(productFirst.before).toBe('')
  expect(productFirst.after).toBe('')
  expect(productFirst.inherited).toBe('')
  const hostDejaVu = await renderDetached(dejaVu, hostFontEnv())
  expect(Buffer.compare(productFirst.parentPng, hostDejaVu)).toBe(0)

  // An earlier SVG in this process initializes fontconfig before product text.
  const parentBefore = await sharp(Buffer.from(dejaVu)).png().toBuffer()
  const packagedDejaVu = await renderProductSvg(dejaVu)
  const packagedSourceHan = await renderProductSvg(sourceHan)
  const parentAfter = await sharp(Buffer.from(dejaVu)).png().toBuffer()
  expect(process.env.FONTCONFIG_FILE).toBe(fontconfigBefore)
  expect(Buffer.compare(parentBefore, parentAfter)).toBe(0)
  expect(await inheritedFontconfig(process.env)).toBe(fontconfigBefore ?? '')
  expect(await inheritedFontconfig(process.env)).not.toContain('dsh-product-font-')
  expect(hostDejaVu.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(await hasDarkPixel(hostDejaVu)).toBe(true)
  expect(await hasDarkPixel(packagedSourceHan)).toBe(true)
  expect(Buffer.compare(packagedDejaVu, hostDejaVu)).not.toBe(0)
  expect(Buffer.compare(packagedDejaVu, packagedSourceHan)).toBe(0)
  expect(Buffer.compare(productFirst.parentPng, packagedDejaVu)).not.toBe(0)
})

const PREPARE_ONLY = [
  "import { prepareProductFonts } from './src/product-font.ts'",
  'await prepareProductFonts(undefined, process.env.DSH_FONT_PARENT)',
  'process.stdout.write("prepared\\n")',
].join('\n')

it('exits after prepareProductFonts when no page is rendered', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-product-font-prepare-'))
  roots.push(parent)
  const child = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', PREPARE_ONLY], {
    cwd: packageRoot,
    env: { ...process.env, DSH_FONT_PARENT: parent },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const result = await waitForExit(child, 20_000)
  expect(result.code, result.stderr).toBe(0)
  expect(result.stdout).toContain('prepared')
  expect(await readdir(parent)).toEqual([])
})

const ONE_SHOT = [
  "import { prepareProductFonts, renderProductSvg } from './src/product-font.ts'",
  'await prepareProductFonts(undefined, process.env.DSH_FONT_PARENT)',
  'await renderProductSvg(process.env.DSH_SVG ?? "")',
  'process.stdout.write("rendered\\n")',
].join('\n')

const PREPARE_HANG = `${PREPARE_ONLY}\nsetInterval(() => {}, 1000)\n`

it('exits a one-shot render and removes the private directory', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-product-font-exit-'))
  roots.push(parent)
  const child = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', ONE_SHOT], {
    cwd: packageRoot,
    env: { ...process.env, DSH_FONT_PARENT: parent, DSH_SVG: familySvg(`'${PRODUCT_FONT_FAMILY}'`) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const result = await waitForExit(child, 20_000)
  expect(result.code, result.stderr).toBe(0)
  expect(result.stdout).toContain('rendered')
  expect(await readdir(parent)).toEqual([])
})

it('removes an orphaned private directory when the next process prepares fonts', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-product-font-orphan-'))
  roots.push(parent)
  const killed = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', PREPARE_HANG], {
    cwd: packageRoot,
    env: { ...process.env, DSH_FONT_PARENT: parent },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  try {
    await readUntil(killed, 'prepared', 20_000)
    const names = (await readdir(parent)).filter(name => name.startsWith('dsh-product-font-'))
    expect(names).toHaveLength(1)
    expect(names[0]).toMatch(new RegExp(`^dsh-product-font-${killed.pid ?? 0}-`))
    const orphan = join(parent, names[0] ?? '')
    const finished = waitForExit(killed, 20_000)
    killed.kill('SIGKILL')
    const result = await finished
    expect(result.signal === 'SIGKILL' || result.code === 137, result.stderr).toBe(true)
    // A killed process runs none of its own cleanup, so the directory stays behind.
    expect(existsSync(orphan)).toBe(true)

    const successor = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', PREPARE_ONLY], {
      cwd: packageRoot,
      env: { ...process.env, DSH_FONT_PARENT: parent },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const successorResult = await waitForExit(successor, 20_000)
    expect(successorResult.code, successorResult.stderr).toBe(0)
    expect(successorResult.stdout).toContain('prepared')
    expect(existsSync(orphan)).toBe(false)
    expect(await readdir(parent)).toEqual([])
  } finally {
    if (killed.exitCode === null && killed.signalCode === null) killed.kill('SIGKILL')
  }
})

it('keeps a live process directory and an unnamed one when it removes orphans', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-product-font-orphan-'))
  roots.push(parent)
  const holder = spawn(process.execPath, ['-e', ''], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true })
  const holderResult = await waitForExit(holder, 20_000)
  expect(holderResult.code, holderResult.stderr).toBe(0)
  const orphan = `dsh-product-font-${holder.pid ?? 0}-orphan`
  const kept = [`dsh-product-font-${process.pid}-live`, 'dsh-product-font-no-process-id']
  for (const name of [...kept, orphan]) await mkdir(join(parent, name))

  // The removed orphan and the kept directories come back from this process's own prepare.
  await prepareProductFonts(undefined, parent)
  expect(existsSync(join(parent, orphan))).toBe(false)
  const created = (await readdir(parent)).filter(name => !kept.includes(name))
  expect(created).toHaveLength(1)
  expect(created[0]).toMatch(new RegExp(`^dsh-product-font-${process.pid}-`))
  await closeProductFonts()
  expect((await readdir(parent)).sort()).toEqual(kept.sort())
})

function waitForExit(child: ChildProcess, ms: number): Promise<{
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}> {
  const out: Buffer[] = []
  const err: Buffer[] = []
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk))
  child.stderr?.on('data', (chunk: Buffer) => err.push(chunk))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`renderer process timed out: ${Buffer.concat(err).toString('utf8')}`))
    }, ms)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({
        code,
        signal,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      })
    })
  })
}

function readUntil(child: ChildProcess, text: string, ms: number): Promise<void> {
  const out: Buffer[] = []
  const stdout = child.stdout
  if (stdout === null) return Promise.reject(new Error('renderer process has no stdout'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`renderer process did not report: ${Buffer.concat(out).toString('utf8')}`))
    }, ms)
    const onData = (chunk: Buffer): void => {
      out.push(chunk)
      if (!Buffer.concat(out).toString('utf8').includes(text)) return
      clearTimeout(timer)
      stdout.off('data', onData)
      resolve()
    }
    stdout.on('data', onData)
  })
}

const PRODUCT_FIRST = [
  "import { spawnSync } from 'node:child_process'",
  "import { closeProductFonts, renderProductSvg } from './src/product-font.ts'",
  'const svg = process.env.DSH_SVG ?? ""',
  'const before = process.env.FONTCONFIG_FILE ?? ""',
  'await renderProductSvg(svg)',
  'const after = process.env.FONTCONFIG_FILE ?? ""',
  'const inherited = spawnSync(process.execPath, ["--eval", "process.stdout.write(process.env.FONTCONFIG_FILE ?? \\"\\")"], { encoding: "utf8" })',
  "const sharp = (await import('sharp')).default",
  'const png = await sharp(Buffer.from(svg)).png().toBuffer()',
  'await closeProductFonts()',
  'process.stdout.write(JSON.stringify({ before, after, inherited: inherited.stdout ?? "", png: png.toString("base64") }))',
].join('\n')

function renderProductFirst(svg: string, env: NodeJS.ProcessEnv): Promise<{
  before: string
  after: string
  inherited: string
  parentPng: Buffer
}> {
  const child = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', PRODUCT_FIRST], {
    cwd: packageRoot,
    env: { ...env, DSH_SVG: svg },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const out: Buffer[] = []
  const err: Buffer[] = []
  child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
  child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`product-first probe exited ${code ?? 'null'}: ${Buffer.concat(err).toString('utf8')}`))
        return
      }
      const body = JSON.parse(Buffer.concat(out).toString('utf8')) as {
        before: string
        after: string
        inherited: string
        png: string
      }
      resolve({
        before: body.before,
        after: body.after,
        inherited: body.inherited,
        parentPng: Buffer.from(body.png, 'base64'),
      })
    })
  })
}

function inheritedFontconfig(env: NodeJS.ProcessEnv): Promise<string> {
  const child = spawn(process.execPath, ['--eval', 'process.stdout.write(process.env.FONTCONFIG_FILE ?? "")'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const out: Buffer[] = []
  child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'))
      else reject(new Error(`fontconfig env probe exited ${code ?? 'null'}`))
    })
  })
}

const PROBE = [
  "import { prepareProductFonts, closeProductFonts } from './src/product-font.ts'",
  'await prepareProductFonts(undefined, process.env.DSH_FONT_PARENT)',
  'await new Promise((resolve) => { process.stdin.once("data", () => resolve(undefined)) })',
  'await closeProductFonts()',
].join('\n')

const probeErrors = new WeakMap<ChildProcessWithoutNullStreams, Buffer[]>()

function spawnProbe(parent: string): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', PROBE], {
    cwd: packageRoot,
    env: { ...process.env, DSH_FONT_PARENT: parent },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const stderr: Buffer[] = []
  probeErrors.set(child, stderr)
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
  return child
}

async function waitForPrivateConfigs(parent: string): Promise<string[]> {
  const deadline = Date.now() + 20_000
  let names: string[] = []
  while (Date.now() < deadline) {
    names = (await readdir(parent)).filter(name => name.startsWith('dsh-product-font-'))
    const texts = await Promise.all(names.map(name => readOptional(join(parent, name, 'fonts.conf'))))
    if (names.length >= 2 && texts.every(text => text !== undefined && text.includes('</fontconfig>') && !text.includes('/usr/share/fonts'))) {
      return names
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`private fontconfig directories were not ready: ${names.join(', ')}`)
}

async function readOptional(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch (error: unknown) {
    // The config is renamed into place; a poll can observe the directory first.
    void error
    return undefined
  }
}

function probeFailure(child: ChildProcessWithoutNullStreams, code: number | null): Error {
  const stderr = Buffer.concat(probeErrors.get(child) ?? []).toString('utf8')
  return new Error(`fontconfig probe exited ${code ?? 'null'}: ${stderr}`)
}

function exited(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return child.exitCode === 0 ? Promise.resolve() : Promise.reject(probeFailure(child, child.exitCode))
  }
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(probeFailure(child, code))
    })
  })
}
