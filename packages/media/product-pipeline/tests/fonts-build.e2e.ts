import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { build } from 'tsdown'
import type { TsdownBundle } from 'tsdown'
import { expect, it } from 'vitest'

it('bundles the Host-emitted font module and renders with resources beside the published lib directory', { retry: 0 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-font-build-'))
  const packageRoot = fileURLToPath(new URL('../', import.meta.url))
  const staged = join(root, 'package')
  let bundles: TsdownBundle[] = []
  let linked = false
  try {
    await mkdir(join(staged, 'lib', 'types'), { recursive: true })
    await cp(join(packageRoot, 'fonts'), join(staged, 'fonts'), { recursive: true })
    await writeFile(join(staged, 'package.json'), JSON.stringify({ type: 'module', dependencies: {
      '@napi-rs/canvas': '1.0.8', sharp: '^0.35.3', zod: '^4.4.3',
    } }))
    await symlink(join(packageRoot, 'node_modules'), join(staged, 'node_modules'), 'junction')
    linked = true
    const config = ts.readConfigFile(join(packageRoot, 'tsconfig.json'), ts.sys.readFile)
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageRoot)
    const program = ts.createProgram([join(packageRoot, 'src', 'fonts.ts')], {
      ...parsed.options, composite: false, incremental: false,
      outDir: join(staged, 'lib', 'types'), rootDir: join(packageRoot, 'src'),
    })
    expect(ts.getPreEmitDiagnostics(program).map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')))
      .toEqual([])
    expect(program.emit().emitSkipped).toBe(false)
    const emitted = join(staged, 'lib', 'types', 'fonts.js')
    bundles = await build({
      cwd: staged, config: false, tsconfig: false, entry: { index: emitted }, outDir: 'lib', format: 'esm',
      platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false,
      report: false, logLevel: 'silent',
    })
    const probe = join(staged, 'probe.mjs')
    await writeFile(probe, `import { rasterizeProductSvg } from './lib/index.js'
const pixels = await rasterizeProductSvg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><text x="0" y="40" font-family="Source Han Sans CN" font-size="30">思源 CN 123</text></svg>'))
console.log(pixels.length)
`)
    const bytes = Number(execFileSync(process.execPath, [probe], { cwd: root, encoding: 'utf8' }).trim())
    expect(bytes).toBeGreaterThan(100)
    expect(await readFile(join(staged, 'lib', 'index.js'), 'utf8')).not.toMatch(/import .*manifest\.json/u)
  } finally {
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    if (linked) await unlink(join(staged, 'node_modules'))
    await rm(root, { recursive: true, force: true })
  }
})
