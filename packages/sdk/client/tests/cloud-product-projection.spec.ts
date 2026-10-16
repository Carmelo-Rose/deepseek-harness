/** Native cloud product records projected through the SDK's public subprocess transport. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createProcessDeepSeekHarness } from '../src/api.ts'

const recordedSession = fileURLToPath(new URL('../../../../snapshots/session/cloud-product-main-unknown/session.v4.jsonl', import.meta.url))
const expectedPath = fileURLToPath(new URL('./expected/cloud-product-projection.json', import.meta.url))
const fakeRuntime = fileURLToPath(new URL('./fake-runtime.ts', import.meta.url))

function isProductProjection(value: unknown): value is Record<string, unknown> & { type: string; data: unknown } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || !('type' in value) || !('data' in value)) return false
  if (value.type === 'productPipeline/cloud-input' || value.type === 'productPipeline/main-plan'
    || value.type === 'productPipeline/job-settled') return true
  if (value.type !== 'user/message' || value.data === null || typeof value.data !== 'object'
    || !('source' in value.data)) return false
  const source = value.data.source
  return source !== null && typeof source === 'object' && 'kind' in source && source.kind === 'tool-jobs'
}

function nativeRecord(value: Record<string, unknown>): Record<string, unknown> {
  const record = { ...value }
  delete record.seq
  delete record.time
  return record
}

it('retains cloud inputs, the main plan, branch settlement and its admitted notice from a recorded Session', async () => {
  const expected = JSON.parse(await readFile(expectedPath, 'utf8')) as {
    finalResponse: string
    nativeEvents: Record<string, unknown>[]
  }
  const nativeEvents = (await readFile(recordedSession, 'utf8')).trim().split('\n')
    .map((line): unknown => JSON.parse(line)).filter(isProductProjection)
  expect(nativeEvents).toEqual(expected.nativeEvents)
  expect(nativeEvents.map(event => event.type)).toEqual([
    'productPipeline/cloud-input', 'productPipeline/main-plan', 'productPipeline/cloud-input',
    'productPipeline/job-settled', 'user/message',
  ])
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fakeRuntime],
    environment: () => ({ ...process.env, FAKE_TEXT: expected.finalResponse, FAKE_SESSION_EVENTS: JSON.stringify(nativeEvents) }),
    description: 'recorded cloud product SDK projection', initializeTimeoutMs: 5000,
  })
  try {
    const result = await harness.run('Read the retained cloud product result.')
    expect(result.finalResponse).toBe(expected.finalResponse)
    expect(result.events.filter(isProductProjection).map(nativeRecord)).toEqual(expected.nativeEvents)
    const notifications = result.notifications.flatMap((notification) => {
      if (notification.method !== 'session.event' || !isProductProjection(notification.params.event)) return []
      expect(notification.params.sessionId).toBe(result.sessionId)
      return [nativeRecord(notification.params.event)]
    })
    expect(notifications).toEqual(expected.nativeEvents)
    expect(result.events.filter(event => event.type === 'assistant/message')
      .flatMap(event => event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : [])))
      .toEqual([expected.finalResponse])
  } finally {
    await harness.close()
  }
})
