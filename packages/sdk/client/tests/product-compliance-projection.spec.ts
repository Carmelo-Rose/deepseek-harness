/** Recorded inspection evidence through the SDK's public subprocess transport. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createProcessDeepSeekHarness } from '../src/api.ts'

const recordedSession = fileURLToPath(new URL('../../../../snapshots/session/product-compliance-materials/session.v4.jsonl', import.meta.url))
const expectedPath = fileURLToPath(new URL('./expected/product-compliance-projection.json', import.meta.url))
const fakeRuntime = fileURLToPath(new URL('./fake-runtime.ts', import.meta.url))

function inspectionEvent(value: unknown): value is Record<string, unknown> & { type: string; data: unknown } {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && 'type' in value && typeof value.type === 'string' && value.type.startsWith('productCompliance/') && 'data' in value
}

function nativeRecord(value: Record<string, unknown>): Record<string, unknown> {
  const record = { ...value }
  delete record.seq
  delete record.time
  return record
}

it.each(['current', 'legacy'] as const)('retains %s inspection inputs, raw answers and report publications', async (version) => {
  const expected = JSON.parse(await readFile(expectedPath, 'utf8')) as {
    finalResponse: string
    nativeEvents: Record<string, unknown>[]
  }
  const nativeEvents = (await readFile(recordedSession, 'utf8')).trim().split('\n')
    .map((line): unknown => JSON.parse(line)).filter(inspectionEvent)
  expect(nativeEvents).toEqual(expected.nativeEvents)
  expect(nativeEvents.map(event => event.type)).toEqual([
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/report-published',
    'productCompliance/model-input',
    'productCompliance/model-output',
    'productCompliance/report-published',
    'productCompliance/report-published',
  ])
  expect(JSON.stringify(nativeEvents)).not.toContain('snapshot-only-key')
  const projectedEvents = nativeEvents.map((event) => {
    if (version === 'current') return event
    if (event.type === 'productCompliance/report-published') {
      const data = { ...event.data as Record<string, unknown> }
      delete data.items
      return { ...event, data }
    }
    if (event.type !== 'productCompliance/model-input') return event
    const data = event.data as { readonly input: Record<string, unknown> }
    const input = { ...data.input }
    delete input.responseFormat
    delete input.thinking
    return { ...event, data: { ...data, input } }
  })
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fakeRuntime],
    environment: () => ({ ...process.env, FAKE_TEXT: expected.finalResponse, FAKE_SESSION_EVENTS: JSON.stringify(projectedEvents) }),
    description: 'recorded product compliance SDK projection', initializeTimeoutMs: 5000,
  })
  try {
    const result = await harness.run('Explain the retained product inspection report without checking it again.')
    expect(result.finalResponse).toBe(expected.finalResponse)
    expect(result.events.filter(inspectionEvent).map(nativeRecord)).toEqual(projectedEvents)
    const notifications = result.notifications.flatMap((notification) => {
      if (notification.method !== 'session.event' || !inspectionEvent(notification.params.event)) return []
      expect(notification.params.sessionId).toBe(result.sessionId)
      return [nativeRecord(notification.params.event)]
    })
    expect(notifications).toEqual(projectedEvents)
    expect(result.events.filter(event => event.type === 'assistant/message')
      .flatMap(event => event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : [])))
      .toEqual([expected.finalResponse])
  } finally {
    await harness.close()
  }
})
