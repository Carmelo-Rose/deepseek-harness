/** A non-Error write rejection is still contained. */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/append.ts', () => ({
  // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- The non-Error rejection is the branch under test.
  appendUiActionLine: () => Promise.reject('disk'),
}))

const { default: UiActionLog } = await import('../src/index.ts')
const { Context } = await import('@deepseek-ai/cordis')

const homes: string[] = []

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

describe('UiActionLog write rejection', () => {
  it('resolves when the append rejects with a non-Error value', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-ui-action-log-reject-'))
    homes.push(home)
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const ctx = new Context()
    const debug = vi.spyOn(ctx.logger, 'debug').mockImplementation(() => undefined)
    try {
      await ctx.plugin(UiActionLog)
      await expect(ctx.uiActionLog.record({
        plugin: 'image2', action: 'retry', target: 'job_abc', at: 1731600000000,
      })).resolves.toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
    expect(debug.mock.calls.some(([message]) => String(message).includes('disk'))).toBe(true)
  })
})
