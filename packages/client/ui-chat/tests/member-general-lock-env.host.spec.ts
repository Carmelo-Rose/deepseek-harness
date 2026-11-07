/** Schema default follows DSH_GATEWAY_ADMIN at import time. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'

describe('member lock when the gateway published a non-administrator', () => {
  it('forces the lock even when the stored field says unlocked, and keeps the saved transcript', async () => {
    process.env.DSH_GATEWAY_ADMIN = 'false'
    const { Config, apply } = await import('../src/index.ts')
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply }, {
      memberGeneralLocked: false, transcriptView: 'verbose',
    })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({
      memberGeneralLocked: true, transcriptView: 'verbose',
    })
    expect(configuration.entry.options.config).toMatchObject({
      memberGeneralLocked: false, transcriptView: 'verbose',
    })
    await configuration.fiber.dispose()
  })
})
