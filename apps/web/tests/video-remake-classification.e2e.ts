/** Owner-authenticated image classification and reconstructable request records. */
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { launchWebScaffold, seedSession } from './scaffold.ts'

it('classifies an image through the authenticated host and records the exact model input first', async () => {
  const requests: string[] = []
  const provider = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString() })
    request.on('end', () => {
      requests.push(body)
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ choices: [{ message: { content: 'PERSON' } }] }))
    })
  })
  await new Promise<void>((resolve) => { provider.listen(0, '127.0.0.1', resolve) })
  const address = provider.address()
  if (address === null || typeof address === 'string') throw new Error('provider did not listen')
  const root = await mkdtemp(join(tmpdir(), 'dsh-remake-classifier-'))
  const overlay = join(root, 'video-remake.yml')
  vi.stubEnv('DSH_REMAKE_TEST_KEY', 'test-only')
  vi.stubEnv('PRODUCT_ANGLE_VISION_BASE_URL', `http://127.0.0.1:${address.port}`)
  vi.stubEnv('PRODUCT_ANGLE_VISION_MODEL', 'product-fixture')
  vi.stubEnv('DSH_MODEL_ROUTING_FILE', '')
  try {
    await writeFile(overlay, '- insert:\n    - id: video-remake\n      name: "@deepseek-ai/dsh-video-remake"\n      config:\n        visionApiKeyEnv: DSH_REMAKE_TEST_KEY\n')
    const anchor = fileURLToPath(new URL('../../../packages/experimental/video-remake/package.json', import.meta.url))
    const scaffold = await launchWebScaffold({ extraOverlayPath: [overlay], extraInstallAnchors: [anchor] })
    try {
      const fixture = await readFile(fileURLToPath(new URL('../../../snapshots/web/video-remake/session.v4.jsonl', import.meta.url)), 'utf8')
      const sessionId = await seedSession(scaffold, fixture, 'remake-classification-test')
      const image = await readFile(fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url)))
      const denied = await fetch(new URL('/api/remake-image-classification', scaffold.baseUrl), {
        method: 'POST', headers: { 'content-type': 'image/png', 'x-dsh-session-id': sessionId }, body: image,
      })
      expect(denied.status).toBe(401)
      const response = await scaffold.hostFetch('/api/remake-image-classification', {
        method: 'POST', headers: { 'content-type': 'image/png', 'x-dsh-session-id': sessionId }, body: image,
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ role: 'person' })
      expect(JSON.parse(requests[0]!)).toMatchObject({ model: 'product-fixture', thinking: { type: 'disabled' } })
      const result = await scaffold.ctx.sessionController.resolveAgent(sessionId)
      if ('error' in result) throw result.error
      const records = result.agent.session.ownEvents().map(pluginRecordOf).filter(record => record?.type === 'plugin:video-remake/classification-input-v1')
      expect(records).toHaveLength(1)
      expect(records[0]?.data).toMatchObject({ model: 'product-fixture', thinking: { type: 'disabled' }, mediaType: 'image/png', image: { bytes: image.length } })
      const invalid = await scaffold.hostFetch('/api/remake-image-classification', {
        method: 'POST', headers: { 'content-type': 'image/png', 'x-dsh-session-id': 'missing-session' }, body: image,
      })
      expect(invalid.status).toBe(404)
    } finally { await scaffold.close() }
  } finally {
    vi.unstubAllEnvs()
    await new Promise<void>((resolve, reject) => { provider.close((error) => { if (error) reject(error); else resolve() }) })
    await rm(overlay, { force: true })
    await rmdir(root)
  }
})
