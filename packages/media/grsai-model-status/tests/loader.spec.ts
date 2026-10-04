import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import type { GrsaiModelStatusSnapshot } from '../src/types.ts'

it('loads maintenance announcements and refuses generation through the shipped headless profile', async (test) => {
  let generateRequests = 0
  let catalogRequests = 0
  const server = createServer((request, response) => {
    if (request.url === '/catalog') {
      catalogRequests += 1
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ code: 0, data: { list: [{
        name: 'gpt-image-2.5-sunburst', type: 'image', closeModel: true, maintenance: '维护中，模型正在修复',
      }, { name: 'gpt-image-2.5', type: 'image', closeModel: true, maintenance: '维护中，模型正在修复' }] } }))
      return
    }
    generateRequests += 1
    response.writeHead(503).end()
  })
  test.onTestFinished(() => new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve()
      else reject(error)
    })
    server.closeAllConnections()
  }))
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  const baseUrl = `http://127.0.0.1:${String(port)}`
  const llm = await startMockLlmServer({
    sequence: ['tool_call_success', 'success'], repeatLast: true,
    toolName: 'generate_image', toolArguments: JSON.stringify({ prompt: 'a plain circle' }),
    successText: '当前图片模型维护中，请选择其他模型',
  })
  test.onTestFinished(() => llm.close())
  const configPath = fileURLToPath(new URL('./fixtures/cordis.patch.yml', import.meta.url))
  const baseComposition = fileURLToPath(new URL('../../../../snapshots/session/text-turn/cordis.yml', import.meta.url))
  let report: { snapshot: GrsaiModelStatusSnapshot; rejection: string } | undefined
  const env: NodeJS.ProcessEnv = {
    GRSAI_TEST_BASE_URL: baseUrl, GRSAI_TEST_CATALOG_URL: `${baseUrl}/catalog`,
    GRSAI_TEST_LLM_URL: llm.baseURL, DEEPSEEK_API_KEY: 'fixture-key', DSH_TELEMETRY_DISABLED: '1',
    DSH_SNAPSHOT: 'record',
  }
  const result = await runLoaderSmoke({
    label: 'Grsai model-status profile', tempDirPrefix: 'grsai-status-profile-',
    binScript: fileURLToPath(new URL('../../../../apps/cli/src/bin.ts', import.meta.url)),
    tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url)),
    configPath, sourceImport: 'tsx/esm',
    binArgs: ['--profile', 'headless', '--patch', baseComposition, '--patch', configPath, '--json', 'Check maintenance'],
    env,
    prepare: async (cwd) => { env.GRSAI_TEST_REPORT = join(cwd, 'status-report.json') },
    inspect: async (cwd) => {
      report = JSON.parse(await readFile(join(cwd, 'status-report.json'), 'utf8')) as typeof report
      const capturePath = process.env.GRSAI_TEST_CAPTURE_SESSION
      if (capturePath !== undefined) {
        const sessionRoot = join(cwd, '.dsh', 'sessions')
        const files = (await readdir(sessionRoot, { recursive: true })).filter(path => path.endsWith('.jsonl'))
        expect(files).toHaveLength(1)
        await writeFile(capturePath, await readFile(join(sessionRoot, files[0]!)))
      }
    },
  })
  expect(result.stderr).not.toContain('UNHANDLED')
  expect(report?.snapshot).toMatchObject({
    timeZone: 'Asia/Shanghai', dailyTimes: ['09:00', '13:00', '16:00'], unknown: false,
    models: [
      { model: 'gpt-image-2.5-sunburst', status: 'maintenance', message: '维护中，模型正在修复' },
      { model: 'gpt-image-2.5', status: 'maintenance', message: '维护中，模型正在修复' },
    ],
  })
  expect(report?.rejection).toContain('维护中')
  expect(catalogRequests).toBe(1)
  expect(generateRequests).toBe(0)
  expect(result.stdout).toContain('当前图片模型维护中，请选择其他模型')
}, LOADER_SMOKE_TEST_TIMEOUT_MS)
