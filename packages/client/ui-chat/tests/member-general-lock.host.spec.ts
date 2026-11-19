/** Launch-time member lock: the stored field never replaces the schema default. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import { Config, apply } from '../src/index.ts'
import {
  configWithoutMemberGeneralLock, gatewayMemberLocksGeneralSettings,
} from '../src/member-general-lock.ts'

describe('gatewayMemberLocksGeneralSettings', () => {
  it('locks only the gateway non-administrator flag', () => {
    expect(gatewayMemberLocksGeneralSettings(undefined)).toBe(false)
    expect(gatewayMemberLocksGeneralSettings('true')).toBe(false)
    expect(gatewayMemberLocksGeneralSettings('false')).toBe(true)
    expect(gatewayMemberLocksGeneralSettings('')).toBe(false)
    expect(gatewayMemberLocksGeneralSettings('0')).toBe(false)
    expect(gatewayMemberLocksGeneralSettings('FALSE')).toBe(false)
  })
})

describe('configWithoutMemberGeneralLock', () => {
  it('copies a stored lock out of a record and leaves every other value in place', () => {
    expect(configWithoutMemberGeneralLock(null)).toBeNull()
    expect(configWithoutMemberGeneralLock(['memberGeneralLocked'])).toEqual(['memberGeneralLocked'])
    const untouched = { transcriptView: 'compact' }
    expect(configWithoutMemberGeneralLock(untouched)).toBe(untouched)
    const stored = { memberGeneralLocked: true, transcriptView: 'verbose' }
    expect(configWithoutMemberGeneralLock(stored)).toEqual({ transcriptView: 'verbose' })
    expect(stored).toEqual({ memberGeneralLocked: true, transcriptView: 'verbose' })
  })
})

describe('ui-chat member lock resolution', () => {
  it('keeps a stored non-specified transcript and ignores a stored lock on first resolve', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply }, {
      memberGeneralLocked: true, transcriptView: 'verbose', performanceUsage: 'detailed',
      collapseTiming: 'next-input', foldedReplies: 'final',
    })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({
      memberGeneralLocked: gatewayMemberLocksGeneralSettings(process.env.DSH_GATEWAY_ADMIN),
      transcriptView: 'verbose', performanceUsage: 'detailed', collapseTiming: 'next-input', foldedReplies: 'final',
    })
    expect(configuration.entry.options.config).toMatchObject({
      memberGeneralLocked: true, transcriptView: 'verbose',
    })
    await configuration.update({ memberGeneralLocked: true, linkOpening: 'new-tab' })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({
      memberGeneralLocked: false, linkOpening: 'new-tab', transcriptView: 'verbose',
    })
    expect(configuration.entry.options.config).toMatchObject({ memberGeneralLocked: true, linkOpening: 'new-tab' })
    await configuration.fiber.dispose()
  })
})
