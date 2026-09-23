/** Emit one deterministic report publication for the TypeScript and Python SDK snapshots. */

/** Cordis fixture identity. */
export const name = 'sdk-luopan-report-event'

/** No services are injected; the fixture observes agent creation. */
export const inject = []

/**
 * Append one model-free report event to the first Agent created by the scenario.
 * @param {import('@deepseek-ai/cordis').Context} ctx - SDK profile fixture context.
 * @returns {void}
 */
export function apply(ctx) {
  let published = false
  ctx.on('agent/created', ({ agent }) => {
    if (published) return
    published = true
    agent.session.append('luopan/report-published', {
      batchId: 'sdk-snapshot-luopan-batch',
      reportId: '1',
      lane: 'main',
      laneLabel: '大盘',
      date: '2026-09-22',
      executedAt: '2026-09-22T01:00:00+08:00',
      runIds: ['2026-09-22T01:00:00+08:00'],
      eventCount: 1,
      categoriesCollected: 1,
      failedCount: 0,
      baselineCount: 0,
      noEventCount: 0,
      l1Counts: { 配饰: 1 },
      includesBacklog: false,
      scopePrefixes: ['video'],
    })
  })
}
