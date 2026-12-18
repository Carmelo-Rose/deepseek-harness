/** Published source, PDF, and spreadsheet chunks retain their bundled license notices. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const packageRoot = resolve(import.meta.dirname, '..')
const bundlePath = join(packageRoot, 'lib/client.js')
const pdfChunkPath = join(packageRoot, 'lib/client.pdf.js')
const require = createRequire(import.meta.url)
const licenseNames = [
  'LICENSE',
  'cmaps/LICENSE',
  'standard_fonts/LICENSE_FOXIT',
  'standard_fonts/LICENSE_LIBERATION',
  'wasm/LICENSE_JBIG2',
  'wasm/LICENSE_OPENJPEG',
  'wasm/LICENSE_PDFJS_JBIG2',
  'wasm/LICENSE_PDFJS_OPENJPEG',
  'wasm/LICENSE_PDFJS_QCMS',
  'wasm/LICENSE_QCMS',
] as const

function run(command: string, args: string[], cwd: string, timeout: number): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout })
  expect(result.error).toBeUndefined()
  expect(result.signal, result.stderr).toBeNull()
  expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

/**
 * Locate a JavaScript pnpm entrypoint when the runner published none.
 * `npm_execpath` is unset under some pnpm versions, and on Windows the bare
 * `pnpm` name resolves only through a `.cmd` shim, which this test refuses to
 * spawn. The installed CLI's own `bin/pnpm.cjs` is the same program.
 * @returns the absolute entrypoint path, or undefined when none is installed.
 */
function installedPnpmEntrypoint(): string | undefined {
  const workspaceEntrypoint = resolve(packageRoot, '../../../node_modules/pnpm/bin/pnpm.cjs')
  if (existsSync(workspaceEntrypoint)) return workspaceEntrypoint
  const shim = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['pnpm'], { encoding: 'utf8' })
  const first = shim.stdout.split('\n').map(line => line.trim()).find(line => line !== '')
  if (first === undefined) return undefined
  const candidate = join(dirname(first), 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  return existsSync(candidate) ? candidate : undefined
}

function runPnpm(args: string[], cwd: string, timeout: number): string {
  const entrypoint = process.env.npm_execpath === undefined || process.env.npm_execpath === ''
    ? installedPnpmEntrypoint()
    : process.env.npm_execpath
  if (entrypoint === undefined || entrypoint === '') {
    if (process.platform === 'win32') throw new Error('npm_execpath is required to run pnpm on Windows')
    return run('pnpm', args, cwd, timeout)
  }
  return /\.[cm]?js$/iu.test(entrypoint)
    ? run(process.execPath, [entrypoint, ...args], cwd, timeout)
    : run(entrypoint, args, cwd, timeout)
}

/** One packed tarball as `pack --json` describes it. */
interface PackReport {
  readonly filename: string
  readonly files: readonly { readonly path: string }[]
}

/**
 * Read one `pack --json` report. npm answers with an array of packed tarballs
 * and pnpm with the single report, so the array's first entry is the same
 * record either way.
 * @param output - the command's stdout.
 * @returns the packed tarball's report.
 */
function packReport(output: string): PackReport {
  const parsed: unknown = JSON.parse(output)
  return (Array.isArray(parsed) ? parsed[0] : parsed) as PackReport
}

describe('published document preview licenses', () => {
  it.skipIf(!existsSync(bundlePath))('keeps bundled licenses in the packed lazy chunks', ({ task }) => {
    expect(existsSync(pdfChunkPath)).toBe(true)
    const output = mkdtempSync(join(tmpdir(), 'dsh-document-preview-pack-'))
    try {
      const packed = packReport(runPnpm([
        'pack', '--json', '--pack-destination', output,
      ], packageRoot, task.timeout))
      expect(packed.files.map(file => file.path)).toContain('lib/client.js')
      expect(packed.files.map(file => file.path)).toContain('lib/pdf-payload.json')
      expect(packed.files.map(file => file.path)).toContain('lib/client.pdf.js')
      expect(packed.files.map(file => file.path)).toContain('lib/client.frontmatter-fields.js')
      expect(packed.files.some(file => file.path.endsWith('pdfjs-NOTICES.txt'))).toBe(false)

      // npm reports the bare tarball name and pnpm its full path, so the
      // destination directory is what locates it either way. Extract from
      // that directory too: a Windows absolute path starting with a drive
      // letter reads as a remote host to GNU tar.
      const tarball = [output, packageRoot]
        .map(base => resolve(base, packed.filename))
        .find(candidate => existsSync(candidate)) ?? resolve(output, packed.filename)
      const client = run('tar', ['-xOf', basename(tarball), 'package/lib/client.js'], dirname(tarball), task.timeout)
      const pdf = run('tar', ['-xOf', basename(tarball), 'package/lib/client.pdf.js'], dirname(tarball), task.timeout)
      expect([...client.matchAll(/require\.async\((["'`])(\.\/client[^"'`/]*\.js)\1\)/gu)].map(match => match[2]))
        .toEqual(['./client.frontmatter-fields.js', './client.pdf.js', './client.source-preview.js', './client.excel.js'])
      expect(client).not.toMatch(/\brequire\((["'`])\.\/client[^"'`/]*\.js\1\)/u)
      expect([...pdf.matchAll(/require\((["'`])(\.\/client[^"'`/]*\.js)\1\)/gu)].map(match => match[2]))
        .toEqual([])
      expect(client).not.toContain('//! Bundled PDF.js license notices')
      expect(client).not.toContain('/pdfjs-dist/')
      expect(pdf).toContain('//! Bundled PDF.js license notices')
      // The Worker source and the decoder files travel in the payload the
      // browser fetches at runtime, so that artifact names the same terms.
      const payload = JSON.parse(run(
        'tar', ['-xOf', basename(tarball), 'package/lib/pdf-payload.json'], dirname(tarball), task.timeout,
      )) as { notices: string; workerSource: string }
      const excel = run('tar', ['-xOf', basename(tarball), 'package/lib/client.excel.js'], dirname(tarball), task.timeout)
      expect(excel).not.toMatch(/\brequire\((["'`])\.\/client[^"'`/]*\.js\1\)/u)
      const code = run('tar', ['-xOf', resolve(packageRoot, packed.filename), 'package/lib/client.source-preview.js'], packageRoot, task.timeout)
      expect(code).not.toMatch(/\brequire(?:\.async)?\((["'`])\.\/client[^"'`/]*\.js\1\)/u)
      expect(code).toContain('//! Bundled source preview license notices')
      const grammarRequire = createRequire(require.resolve('@codemirror/language-data'))
      for (const dependency of [
        '@codemirror/commands', '@codemirror/language', '@codemirror/language-data',
        '@codemirror/search', '@codemirror/state', '@codemirror/view', '@lezer/highlight',
        '@codemirror/lang-vue', '@codemirror/legacy-modes/mode/clike',
      ]) {
        const resolver = dependency === '@codemirror/lang-vue' || dependency.startsWith('@codemirror/legacy-modes/') ? grammarRequire : require
        const root = dirname(dirname(resolver.resolve(dependency)))
        const license = readFileSync(join(root, 'LICENSE'), 'utf8').trimEnd()
        expect(code, dependency).toContain(license.split('\n').map(line => `// ${line}`).join('\n'))
      }
      expect(client).not.toContain('class EditorView')
      expect(code).toContain('class EditorView')
      expect([...code.matchAll(/\bclass EditorState\b/gu)]).toHaveLength(1)
      let sourceInitialized = false
      runInNewContext(code, { window: { __ModuleLoader__: { load: (registration: {
        factory: (resolve: (specifier: string) => unknown) => { SourcePreview: unknown }
      }) => {
        const loaded = registration.factory((specifier) => {
          if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client') return {}
          if (specifier === 'react' || specifier === 'react/jsx-runtime') return require(specifier)
          throw new Error(`Unexpected browser dependency: ${specifier}`)
        })
        expect(typeof loaded.SourcePreview).toBe('function')
        sourceInitialized = true
      } } } })
      expect(sourceInitialized).toBe(true)
      expect(client).not.toContain('FortuneSheet')
      expect(excel).toContain('//! Bundled spreadsheet license notices')
      expect(excel).toContain('Copyright (c) 2022 Suzhou Ruilisi Technology Co., Ltd')
      expect(excel).toContain('Permission is hereby granted, free of charge')
      for (const dependency of ['xlsx', 'papaparse']) {
        const root = dirname(require.resolve(dependency === 'xlsx' ? dependency : `${dependency}/package.json`))
        const license = readFileSync(join(root, 'LICENSE'), 'utf8').trimEnd()
        expect(excel).toContain(license.split('\n').map(line => `// ${line}`).join('\n'))
      }
      const packedPath = resolve(packageRoot, packed.filename)
      const frontmatter = run('tar', ['-xOf', basename(packedPath), 'package/lib/client.frontmatter-fields.js'], dirname(packedPath), task.timeout)
      expect(frontmatter).not.toMatch(/\brequire\((["'`])\.\/client[^"'`/]*\.js\1\)/u)
      let frontmatterInitialized = false
      runInNewContext(frontmatter, { window: { __ModuleLoader__: { load: (registration: {
        factory: (resolve: (specifier: string) => unknown) => { FrontmatterFields: unknown }
      }) => {
        const loaded = registration.factory((specifier) => {
          if (specifier === 'react' || specifier === 'react/jsx-runtime') return require(specifier)
          throw new Error(`Unexpected browser dependency: ${specifier}`)
        })
        expect(typeof loaded.FrontmatterFields).toBe('function')
        frontmatterInitialized = true
      } } } })
      expect(frontmatterInitialized).toBe(true)
      let initialized = false
      runInNewContext(excel, { window: { __ModuleLoader__: { load: (registration: {
        factory: (resolve: (specifier: string) => unknown) => { ExcelBody: unknown }
      }) => {
        const loaded = registration.factory((specifier) => {
          if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client') return {}
          if (specifier === 'react' || specifier === 'react/jsx-runtime' || specifier === 'react-dom') return require(specifier)
          throw new Error(`Unexpected browser dependency: ${specifier}`)
        })
        expect(typeof loaded.ExcelBody).toBe('function')
        initialized = true
      } } } })
      expect(initialized).toBe(true)
      const pdfRoot = dirname(require.resolve('pdfjs-dist/package.json'))
      for (const name of licenseNames) {
        const source = readFileSync(join(pdfRoot, name), 'utf8').trimEnd()
        const commented = [`// ${name}`, '// ', ...source.split('\n').map(line => `// ${line}`)].join('\n')
        expect(pdf, `${name} must be visible in package/lib/client.pdf.js`).toContain(commented)
        expect(payload.notices, `${name} must be visible in package/lib/pdf-payload.json`).toContain(`${name}\n\n${source}`)
      }
      expect(payload.workerSource.length).toBeGreaterThan(0)
      expect(client.includes(payload.workerSource)).toBe(false)
    } finally {
      rmSync(output, { recursive: true, force: true })
    }
    // Packing this bundle runs a real `pack` and a real `tar`; both share this
    // budget through `task.timeout`, and the default five seconds is not enough
    // for them under a loaded full-suite run.
  }, 120_000)
})
