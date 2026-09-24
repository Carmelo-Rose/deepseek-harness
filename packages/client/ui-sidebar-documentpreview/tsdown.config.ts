import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Rolldown, type TsdownPlugin, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'
import { PDF_PAYLOAD_FILE } from './src/pdf-payload-path.ts'

const PACKAGE = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview'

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

const bundle = clientBundle(PACKAGE, ['lib/types/index.js'], {
  lib: { plugins: [pdfPayload] },
  clientBanner: fileName => fileName.endsWith('client.pdf.js') ? pdfLicenseBanner()
    : fileName.endsWith('client.excel.js') ? excelLicenseBanner() : undefined,
})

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

export default (options: Parameters<typeof bundle>[0]): UserConfig[] => bundle(options).map(config =>
  config.name?.endsWith('/client') === true ? {
    ...config,
    inputOptions: {
      ...config.inputOptions,
      resolve: { ...config.inputOptions?.resolve, mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
    },
    plugins: [config.plugins, excelWorker],
  } : config,
)
