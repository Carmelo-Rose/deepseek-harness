/** Embed the browser spreadsheet worker in a lazy Client chunk. */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Rolldown, type TsdownPlugin, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const workerId = '\0dsh-inventory-worker'
const workerDependencies = ['exceljs', 'fflate']
const require = createRequire(import.meta.url)

function workerNotices(): string {
  const files = [
    join(dirname(require.resolve('exceljs/package.json')), 'LICENSE'),
    join(dirname(dirname(require.resolve('fflate'))), 'LICENSE'),
  ]
  return files.flatMap(file => readFileSync(file, 'utf8').trimEnd().split(/\r?\n/)).map(line => `// ${line}`).join('\n')
}

const workerPlugin: TsdownPlugin = {
  name: 'dsh-inventory-worker-source',
  resolveId(source) {
    return source === '../worker.ts?raw' ? workerId : null
  },
  async load(id) {
    if (id !== workerId) return null
    const entry = join(import.meta.dirname, 'src/worker.ts')
    for (const dependency of workerDependencies) await this.resolve(dependency, entry)
    const worker = await Rolldown.rolldown({
      input: entry,
      platform: 'browser',
      resolve: { mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
    })
    try {
      const { output } = await worker.generate({ format: 'iife', minify: true })
      const chunk = output[0]
      if (chunk?.type !== 'chunk') throw new Error('Inventory Worker bundle is missing')
      for (const path of Object.keys(chunk.modules)) this.addWatchFile(path)
      return `export default ${JSON.stringify(chunk.code)};`
    } finally {
      await worker.close()
    }
  },
}

const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  hostPhase: true,
  clientBanner: fileName => fileName.endsWith('client.worker-script.js') ? workerNotices() : undefined,
})

export default (options: Parameters<typeof bundle>[0]): UserConfig[] => bundle(options).map(config =>
  config.name?.endsWith('/client') === true ? { ...config, plugins: [config.plugins, workerPlugin] } : config,
)
