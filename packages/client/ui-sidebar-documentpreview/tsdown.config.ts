import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const bundle = clientBundle('@deepseek-ai/dsh-client-ui-sidebar-documentpreview', ['lib/types/index.js'], {
  clientBanner: fileName => fileName.endsWith('client.pdf.js') ? pdfLicenseBanner() : undefined,
})
const require = createRequire(import.meta.url)
const packageRoot = fileURLToPath(new URL('.', import.meta.url))

/** License files for PDF.js and the data served beside its runtime. */
function pdfLicenseFiles(root: string): string[] {
  return ['LICENSE', ...['cmaps', 'standard_fonts', 'wasm'].flatMap(directory =>
    readdirSync(join(root, directory)).filter(name => name.startsWith('LICENSE')).sort()
      .map(name => `${directory}/${name}`),
  )]
}

/** Keep every bundled PDF.js license visible in the published client artifact. */
function pdfLicenseBanner(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const notice = pdfLicenseFiles(root).map(name =>
    `${name}\n\n${readFileSync(join(root, name), 'utf8').trimEnd()}`,
  ).join('\n\n')
  return ['//! Bundled PDF.js license notices', ...notice.split('\n').map(line => `// ${line}`)].join('\n')
}

/** Original filenames mapped to base64, in the same PDF.js version as the worker. */
function pdfAssets(): Readonly<Record<string, Readonly<Record<string, string>>>> {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  return Object.fromEntries([
    ['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm'],
  ].map(([kind, directory]) => [kind, Object.fromEntries(
    readdirSync(join(root, directory!)).filter(name => !name.startsWith('LICENSE')).sort()
      .map(name => [name, readFileSync(join(root, directory!, name)).toString('base64')]),
  )]))
}

/** Emit worker source and decoder files next to client.js; they are not inlined. */
const pdfPayload: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-pdf-payload',
  buildStart() {
    const root = dirname(require.resolve('pdfjs-dist/package.json'))
    const workerPath = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs')
    this.addWatchFile(workerPath)
    const assets = pdfAssets()
    for (const [kind, directory] of [
      ['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm'],
    ] as const) {
      for (const name of Object.keys(assets[kind]!)) {
        this.addWatchFile(join(root, directory, name))
      }
    }
    mkdirSync(join(packageRoot, 'lib'), { recursive: true })
    writeFileSync(join(packageRoot, 'lib', 'pdf-payload.json'), JSON.stringify({
      workerSource: readFileSync(workerPath, 'utf8'),
      assets,
    }))
  },
}]

export default (options: Parameters<typeof bundle>[0]): UserConfig[] => bundle(options).map(config =>
  config.name?.endsWith('/client') === true ? {
    ...config,
    plugins: [config.plugins, pdfPayload],
  } : config,
)
