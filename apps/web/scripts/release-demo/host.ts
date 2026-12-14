import { spawn } from 'node:child_process'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { originals, product, root, templates, type Options } from './recipe.ts'

/** Only a live take loads the model-facing tool. The browser never receives a production URL. */
export async function withHost(run: string, options: Options, visit: (url: string, input: string) => Promise<void>, review = false) {
  const sourceRoot = join(run, 'input')
  const input = join(sourceRoot, product.code, '原图')
  const detailRoot = join(run, 'output')
  const documentsDirectory = join(run, 'documents')
  const home = join(run, 'home')
  for (const dir of [input, detailRoot, documentsDirectory, home]) await mkdir(dir, { recursive: true })
  if (options.input) {
    for (const { name } of await originals(options.input)) await copyFile(join(options.input, name), join(input, name))
  } else {
    await copyFile(join(templates, product.template, 'preview.jpg'), join(input, 'H-026.jpg'))
  }
  const live = options.mode.kind === 'live'
  if (review && live) throw Error('审核预览不允许真实生成')
  const patch = join(run, 'record.json')
  const env = process.env
  if (live) {
    for (const key of ['COMFYUI_URL', 'TOOLBOX_GATEWAY_URL'] as const) {
      const address = env[key]
      if (!address || !URL.canParse(address)) throw Error('整套实录需要有效的 ' + key)
      const url = new URL(address)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw Error(key + ' 只能填写不含凭据和查询参数的服务地址')
      }
    }
    if (!env.TOOLBOX_TOKEN || !env.DEEPSEEK_API_KEY) throw Error('整套实录需要 TOOLBOX_TOKEN 和 DEEPSEEK_API_KEY')
  }
  await writeFile(patch, JSON.stringify([
    { id: 'ui-release-notes', disabled: true },
    ...(review ? [{ id: 'web-runtime', config: { releaseMediaDir: join(run, 'release-media') } }] : []),
    { id: 'workspace-controller', config: { documentsDirectory } },
    ...(live ? [{ id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs', disabled: false }] : []),
    { insert: [
      ...(review ? [{ id: 'review-release-notes', name: pathToFileURL(join(run, 'plugin/lib/index.js')).href }] : []),
      { id: 'product-pipeline', name: '@deepseek-ai/dsh-product-pipeline', config: {
        sourceRoot: sourceRoot.replaceAll('\\', '/'), detailRoot: detailRoot.replaceAll('\\', '/'),
        templatesDir: templates.replaceAll('\\', '/'), outputFolderLayout: 'relative',
        testMode: !live, paidSlotsEnabled: live, angleVisionEnabled: live, anglePrototypeEnabled: false,
        ...(live ? { comfyUrl: env.COMFYUI_URL, gatewayUrl: env.TOOLBOX_GATEWAY_URL,
          gatewayTokenEnv: 'TOOLBOX_TOKEN', angleVisionApiKeyEnv: 'DEEPSEEK_API_KEY' } : {}),
      } },
      ...(live ? [{ id: 'tool-product-pipeline', name: '@deepseek-ai/dsh-tool-product-pipeline' }] : []),
      { id: 'ui-product-pipeline', name: '@deepseek-ai/dsh-ui-product-pipeline' },
    ] },
  ]))
  const child = spawn(process.execPath, [
    '--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', '--patch', 'apps/web/tests/pin-browse-picker.overlay.yml',
    '--patch', patch, '--host', '127.0.0.1', '--port', '0', '--no-open',
  ], { cwd: root, env: { ...env, DSH_HOME: home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stderr.resume()
  const close = () => { child.kill() }
  process.once('exit', close)
  const lines = createInterface({ input: child.stdout })
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('隔离 Web 启动超时')), 90_000)
      const finish = () => clearTimeout(timeout)
      child.once('error', (error) => { finish(); reject(error) })
      child.once('exit', (code) => { finish(); reject(Error('隔离 Web 提前退出，检查本机 Web 构建和插件配置。退出码 ' + String(code))) })
      lines.on('line', (line) => {
        const address = /^dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)$/.exec(line)?.[1]
        if (address) { finish(); resolve(address) }
      })
    })
    await visit(url, input)
  } finally {
    lines.close()
    close()
    process.off('exit', close)
  }
}
