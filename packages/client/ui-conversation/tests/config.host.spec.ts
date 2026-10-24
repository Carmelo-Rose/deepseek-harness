import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_BUSY_ENTER_BEHAVIOR, Config, apply,
} from '@deepseek-ai/dsh-client-ui-conversation'


describe('ui-conversation host', () => {
  it('registers, validates, and disposes the durable busy-Enter preference', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({ busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, pinnedToolIds: [] })
    await configuration.update({ busyEnter: 'steer', pinnedToolIds: [] })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({ busyEnter: 'steer', pinnedToolIds: [] })
    await expect(configuration.update({ busyEnter: 'invalid' })).rejects.toThrow()
    await configuration.update({ pinnedToolIds: ['image2', 'future-tool'] })
    expect(plainConfig(fiber.config)).toMatchObject({ pinnedToolIds: ['image2', 'future-tool'] })
    await expect(configuration.update({ pinnedToolIds: [1] })).rejects.toThrow()
    await configuration.update({ pinnedToolIds: [] })
    expect(plainConfig(fiber.config)).toMatchObject({ pinnedToolIds: [] })
    await fiber.dispose()
  })
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(ctx => ctx.plugin(HostPlugin)))
