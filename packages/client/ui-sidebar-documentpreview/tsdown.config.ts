import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Rolldown, type TsdownPlugin, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'
import { PDF_PAYLOAD_FILE } from './src/pdf-payload-path.ts'

/** PDF.js 6 BinaryDataFactory request kinds, as the directories holding each kind's files. */
const ASSET_DIRECTORIES = [
  ['cMapUrl', 'cmaps'],
  ['standardFontDataUrl', 'standard_fonts'],
  ['wasmUrl', 'wasm'],
] as const

const require = createRequire(import.meta.url)

/** Installed PDF.js package root, from which the worker and decoder files are read. */
function pdfjsRoot(): string {
  return dirname(require.resolve('pdfjs-dist/package.json'))
}

/** FortuneSheet omits its repository license from the npm payload. */
function excelLicenseBanner(): string {
  const fortune = readFileSync(join(import.meta.dirname, 'licenses/FortuneSheet.txt'), 'utf8')
  const excel = readFileSync(join(dirname(require.resolve('exceljs/package.json')), 'LICENSE'), 'utf8')
  const xml = readFileSync(join(dirname(dirname(require.resolve('fast-xml-parser'))), 'LICENSE'), 'utf8')
  const csv = readFileSync(join(dirname(require.resolve('papaparse/package.json')), 'LICENSE'), 'utf8')
  const zip = readFileSync(join(dirname(require.resolve('fflate/package.json')), 'LICENSE'), 'utf8')
  const xlsRoot = dirname(require.resolve('xlsx'))
  const xls = readdirSync(xlsRoot).filter(name => /^(LICENSE|NOTICE)(\.|$)/u.test(name)).sort()
    .map(name => readFileSync(join(xlsRoot, name), 'utf8')).join('\n')
  return ['//! Bundled spreadsheet license notices', ...`${fortune}\n${excel}\n${xml}\n${csv}\n${zip}\n${xls}`.trimEnd().split('\n').map(line => `// ${line}`)].join('\n')
}

/** License files for PDF.js and the data served beside its runtime. */
function pdfLicenseFiles(root: string): string[] {
  return ['LICENSE', ...ASSET_DIRECTORIES.flatMap(([, directory]) =>
    readdirSync(join(root, directory)).filter(name => name.startsWith('LICENSE')).sort()
      .map(name => `${directory}/${name}`),
  )]
}

/**
 * PDF.js license text, named per file. Both artifacts carrying PDF.js code
 * disclose it: the Worker source travels in the payload, so the artifact the
 * browser fetches at runtime must name the terms on its own.
 * @param root - installed PDF.js package root.
 * @returns the concatenated notices, each introduced by its license file path.
 */
function pdfLicenseNotice(root: string): string {
  return pdfLicenseFiles(root).map(name =>
    `${name}\n\n${readFileSync(join(root, name), 'utf8').trimEnd()}`,
  ).join('\n\n')
}

/** Keep every bundled PDF.js license visible in the published client artifact. */
function pdfLicenseBanner(): string {
  const notice = pdfLicenseNotice(pdfjsRoot())
  return ['//! Bundled PDF.js license notices', ...notice.split('\n').map(line => `// ${line}`)].join('\n')
}

/** The payload artifact, with every file it was read from. */
interface PdfPayloadArtifact {
  /** Serialized `workerSource`, `assets`, and `notices`, served verbatim. */
  readonly json: string
  /** Read files, registered as build watch dependencies. */
  readonly sources: readonly string[]
}

/**
 * Serialize the worker source and decoder files into one lazily fetched
 * artifact. Both halves were previously inlined into `lib/client.js`, which
 * meant every Web client downloaded them at boot whether or not it opened a
 * PDF; the Host half now serves them from a route the first PDF open requests.
 * @returns the serialized artifact plus its read files.
 */
function pdfPayloadArtifact(): PdfPayloadArtifact {
  const root = pdfjsRoot()
  const worker = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs')
  const sources = [worker]
  const assets = Object.fromEntries(ASSET_DIRECTORIES.map(([kind, directory]) => [kind, Object.fromEntries(
    readdirSync(join(root, directory)).filter(name => !name.startsWith('LICENSE')).sort()
      .map((name) => {
        const file = join(root, directory, name)
        sources.push(file)
        return [name, readFileSync(file).toString('base64')]
      }),
  )]))
  return {
    json: JSON.stringify({
      workerSource: readFileSync(worker, 'utf8'),
      assets,
      notices: pdfLicenseNotice(root),
    }),
    sources,
  }
}

/** Emit the payload beside the Node half that serves it. */
const pdfPayload: TsdownPlugin = {
  name: 'dsh-pdf-payload',
  buildStart() {
    const { json, sources } = pdfPayloadArtifact()
    for (const source of sources) this.addWatchFile(source)
    this.emitFile({ type: 'asset', fileName: PDF_PAYLOAD_FILE, source: json })
  },
}

/** Embed a self-contained browser parser without giving it a loader-module dependency. */
const excelWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-excel-worker-source',
  resolveId(source) { return source === './worker.ts?raw' ? '\0dsh-excel-worker-source' : null },
  async load(id) {
    if (id !== '\0dsh-excel-worker-source') return null
    const parent = this
    const worker = await Rolldown.rolldown({
      input: join(import.meta.dirname, 'src/client/excel/worker.ts'), platform: 'browser',
      resolve: { mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
      transform: { define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
      plugins: [{
        name: 'dsh-excel-worker-dependencies',
        async resolveId(source, importer) {
          // The outer build's license analysis must also see imports embedded in Worker text.
          if (importer?.startsWith(join(import.meta.dirname, 'src')) && !source.startsWith('.')) await parent.resolve(source, importer)
          return null
        },
      }],
    })
    try {
      const result = await worker.generate({ format: 'iife', minify: true })
      const chunk = result.output[0]
      if (chunk?.type !== 'chunk') throw new Error('Excel parser did not emit a JavaScript chunk')
      for (const path of Object.keys(chunk.modules)) this.addWatchFile(path)
      return `export default ${JSON.stringify(chunk.code)};`
    } finally { await worker.close() }
  },
}]

const unusedGrammar = '\0dsh-unused-grammar'

/**
 * Grammar modules the editor can load: `src/client/source/editor.ts` resolves a language the same way, and only
 * files with a code-highlight suffix reach it, so every other `@codemirror/language-data` grammar is unreachable.
 * @param fromSource - whether the bundle consumes source files. Artifact builds load the compiled language table.
 * @returns the dynamic-import specifiers of the reachable language descriptions.
 */
async function reachableGrammars(fromSource: boolean): Promise<ReadonlySet<string>> {
  const { LanguageDescription } = await import('@codemirror/language')
  const { languages } = await import('@codemirror/language-data')
  let codeLanguage: typeof import('@deepseek-ai/dsh-util-code-language')
  if (fromSource) {
    codeLanguage = await import('@deepseek-ai/dsh-util-code-language/src/index.ts')
  } else {
    codeLanguage = await import('@deepseek-ai/dsh-util-code-language')
  }
  const { CODE_HIGHLIGHT_EXTENSIONS, languageForPath } = codeLanguage
  const specifiers = new Set<string>()
  for (const extension of CODE_HIGHLIGHT_EXTENSIONS) {
    const path = `file.${extension}`
    const language = LanguageDescription.matchLanguageName(languages, languageForPath(path) ?? '', false)
      ?? LanguageDescription.matchFilename(languages, path)
    // language-data keeps each loader's dynamic import on the description; its source names the grammar module.
    const loader = (language as { loadFunc?: () => unknown } | null)?.loadFunc
    for (const match of String(loader).matchAll(/import\(["']([^"']+)["']\)/gu)) specifiers.add(match[1]!)
  }
  if (specifiers.size === 0) throw new Error('tsdown: no reachable @codemirror/language-data grammar was found')
  return specifiers
}

/** Remove the named plugin, which must not run in a nested build. */
function withoutPlugin(option: UserConfig['plugins'], name: string): UserConfig['plugins'] {
  if (Array.isArray(option)) return option.map(item => withoutPlugin(item, name))
  return option !== null && typeof option === 'object' && 'name' in option && option.name === name ? null : option
}

/** Keep CodeMirror and its grammar imports in one lazy module with one state identity. */
function sourcePreview(config: UserConfig, onLicenses: (banner: string) => void): NonNullable<UserConfig['plugins']> {
  const sourceEntry = join(import.meta.dirname, 'src/client/source/source-preview.tsx')
  const compiledEntry = join(import.meta.dirname, 'lib/types/client/source/source-preview.js')
  return [{
    name: 'dsh-source-preview',
    load: {
      order: 'pre',
      async handler(id) {
        if (id !== sourceEntry && id !== compiledEntry) return null
        const parent = this
        const grammars = await reachableGrammars(id === sourceEntry)
        const source = await Rolldown.rolldown({
          ...config.inputOptions,
          input: id,
          platform: 'browser',
          external: config.deps?.neverBundle,
          transform: { define: config.define, jsx: { runtime: 'automatic' } },
          plugins: [{
            // The outer build compiles these stylesheets so they register with its chunk's style factory.
            name: 'dsh-source-preview-stylesheets',
            resolveId(specifier) { return specifier.endsWith('.css') ? { id: specifier, external: true } : null },
          }, {
            // Replace grammars no code-highlight suffix can reach, so they stay out of the chunk.
            name: 'dsh-source-preview-grammars',
            resolveId(specifier, importer, options) {
              if (options.kind !== 'dynamic-import' || importer === undefined
                || !/[\\/]@codemirror[\\/]language-data[\\/]/u.test(importer)) return null
              return grammars.has(specifier) ? null : { id: unusedGrammar }
            },
            load(id) {
              return id === unusedGrammar ? 'throw new Error("ui-sidebar-documentpreview: this grammar is not bundled")' : null
            },
          }, withoutPlugin(config.plugins, 'dsh-client-style-factory'), {
            name: 'dsh-source-preview-dependencies',
            async resolveId(specifier, importer) {
              // Keep embedded dependencies visible to the outer license analysis.
              if (importer !== undefined && !specifier.startsWith('.') && !specifier.startsWith('\0')) {
                await parent.resolve(specifier, importer)
              }
              return null
            },
          }],
        })
        try {
          const result = await source.generate({ format: 'esm', codeSplitting: false, sourcemap: true, file: id })
          const chunk = result.output[0]
          if (chunk?.type !== 'chunk') throw new Error('Source preview did not emit a JavaScript chunk')
          const roots = new Set(Object.keys(chunk.modules).flatMap((path) => {
            const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//u.exec(path.replaceAll('\\', '/'))
            return match === null ? [] : [match[1]!]
          }))
          const notices = new Set([...roots].sort().map((root) => {
            const path = join(root, 'LICENSE')
            parent.addWatchFile(path)
            return readFileSync(path, 'utf8').trimEnd()
          }))
          onLicenses(['//! Bundled source preview license notices',
            ...[...notices].join('\n\n').split('\n').map(line => `// ${line}`)].join('\n'))
          for (const path of await source.watchFiles) this.addWatchFile(path)
          return { code: chunk.code, map: chunk.map }
        } finally { await source.close() }
      },
    },
  }]
}

export default (options: Parameters<ReturnType<typeof clientBundle>>[0]): UserConfig[] => {
  let sourceLicenses = ''
  const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
    lib: { plugins: [pdfPayload] },
    clientBanner: (fileName) => {
      if (fileName.endsWith('client.pdf.js')) return pdfLicenseBanner()
      if (fileName.endsWith('client.excel.js')) return excelLicenseBanner()
      if (fileName.endsWith('client.source-preview.js')) return sourceLicenses
      return undefined
    },
  })
  return bundle(options).map(config =>
    config.name?.endsWith('/client') === true ? {
      ...config,
      inputOptions: {
        ...config.inputOptions,
        resolve: { ...config.inputOptions?.resolve, mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
      },
      plugins: [config.plugins, sourcePreview(config, (banner) => { sourceLicenses = banner }), excelWorker],
    } : config,
  )
}
