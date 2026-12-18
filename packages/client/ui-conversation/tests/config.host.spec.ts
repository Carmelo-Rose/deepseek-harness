import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import { DEFAULT_BUSY_ENTER_BEHAVIOR } from '../src/submission-settings.ts'


describe('ui-conversation host', () => {
  it('registers, validates, and disposes the durable busy-Enter preference', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    const configuration = await liveConfig(ctx, HostPlugin)
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, pinnedToolIds: [], maxConcurrentFileUploads: 2,
      maxConcurrentImageReads: 4, originalImageBudgetBytes: 64 * 1024 * 1024,
      heroComposerEffect: 'snow', hideHeroWorkspace: true,
    })
    await configuration.update({
      busyEnter: 'steer', pinnedToolIds: [], maxConcurrentFileUploads: 2, maxConcurrentImageReads: 4,
      originalImageBudgetBytes: 64 * 1024 * 1024, heroComposerEffect: 'none', hideHeroWorkspace: false,
    })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      busyEnter: 'steer', pinnedToolIds: [], maxConcurrentFileUploads: 2, maxConcurrentImageReads: 4,
      originalImageBudgetBytes: 64 * 1024 * 1024, heroComposerEffect: 'none', hideHeroWorkspace: false,
    })
    await expect(configuration.update({ busyEnter: 'invalid' })).rejects.toThrow()
    await expect(configuration.update({ heroComposerEffect: 'invalid' })).rejects.toThrow()
    await configuration.update({ pinnedToolIds: ['image2', 'future-tool'] })
    expect(plainConfig(fiber.config)).toMatchObject({ pinnedToolIds: ['image2', 'future-tool'] })
    await expect(configuration.update({ pinnedToolIds: [1] })).rejects.toThrow()
    await configuration.update({ pinnedToolIds: [] })
    expect(plainConfig(fiber.config)).toMatchObject({ pinnedToolIds: [] })
    await fiber.dispose()
  })
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(async (ctx) => {
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  return ctx.plugin(HostPlugin)
}))
