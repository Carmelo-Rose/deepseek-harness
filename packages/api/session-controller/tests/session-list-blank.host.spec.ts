/**
 * The summary blank bit means "conversation not started" (no model-loop turn,
 * Image2 job, or Luopan report has started), not "log empty": standalone plugin events —
 * command lifecycle records, plan/mode, permission knob events, session titles
 * — never flip it, so running /plan or /goal on a fresh session keeps it
 * list-hidden and reusable. The first accepted prompt's turn/start or
 * image2/job-start or luopan/report-published clears it. The host/session-added frame shares the same
 * predicate function (covered by the workspace spec's frame assertion).
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { Agent } from '@deepseek-ai/dsh-agent'
import SessionStore from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { CommandId } from '@deepseek-ai/dsh-commands/brand'
// Side-effect type imports: the configuration-event SessionEventMap merges.
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
// Side-effect type import: the configuration-event SessionEventMap merges Image2 job events.
import type {} from '@deepseek-ai/dsh-image2-mode/types'
import type { VideoJobId } from '@deepseek-ai/dsh-tool-generate-video/types'
import { createSessionTestRemote, type TestSessionRemote } from './test-remote.ts'

async function harness(): Promise<{ ctx: Context; remote: TestSessionRemote; attach: (session: Session) => Promise<void> }> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  return {
    ctx,
    remote: await createSessionTestRemote(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/tmp' }),
    attach: async (session) => {
      await ctx.agents.register({ id: session.id, session, status: 'idle', ctx } as Agent)
    },
  }
}

/** Append the standalone (non-conversation) event family a fresh session can accumulate. */
function appendStandalone(session: Session): void {
  session.append('command/run', {
    commandId: CommandId('blank-cmd-1'), name: 'plan', args: '', source: { kind: 'user' },
  })
  session.append('plan/mode', { active: true })
  session.append('command/done', { commandId: CommandId('blank-cmd-1'), kind: 'success', text: 'Plan mode on.' })
  session.append('session/title', {
    title: 'standalone title', messageSeqs: [], source: { kind: 'fallback' },
  })
  // Permission configuration events from a /permission switch on a fresh session.
  session.append('permission/preset', { preset: 'danger-full-access' })
  session.append('sandbox/mode', { mode: 'danger-full-access' })
}

async function listBlank(remote: TestSessionRemote, id: string): Promise<boolean | undefined> {
  const result = await remote.list({})
  if (!result.ok) throw new Error('list failed')
  return result.value.items.find(item => item.sessionId === id)?.blank
}

describe('summary blank = conversation not started', () => {
  it('keeps a direct-video Session visible and advances activity on completion', async () => {
    const { ctx, remote, attach } = await harness()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const session = ctx.sessions.create()
      await attach(session)
      const settings = {
        jobId: 'list-video-job' as VideoJobId, prompt: 'paper plane', aspectRatio: 'portrait' as const,
        resolution: '768p' as const, duration: 5, content: [],
      }
      vi.setSystemTime(2_000)
      session.append('video/generation', { ...settings, status: 'running' })
      expect(await listBlank(remote, session.id)).toBe(false)
      vi.setSystemTime(3_000)
      session.append('video/generation', { ...settings, status: 'failed', error: 'provider unavailable' })
      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({ blank: false, updatedAt: 3_000 })
    } finally {
      vi.useRealTimers()
      await ctx.fiber.dispose()
    }
  })

  it('standalone events (command lifecycle, plan/mode, title) keep the session blank', async () => {
    const { ctx, remote, attach } = await harness()
    const session = ctx.sessions.create()
    await attach(session)
    expect(await listBlank(remote, session.id)).toBe(true)
    appendStandalone(session)
    expect(await listBlank(remote, session.id)).toBe(true)
  })

  it('the first turn clears blank', async () => {
    const { ctx, remote, attach } = await harness()
    const session = ctx.sessions.create()
    await attach(session)
    appendStandalone(session)
    session.append('turn/start', { turn: 0 })
    expect(await listBlank(remote, session.id)).toBe(false)
  })

  it('an Image2 job start clears blank and advances the latest prompt time', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000))
      const { ctx, remote, attach } = await harness()
      const session = ctx.sessions.create()
      await attach(session)
      vi.setSystemTime(new Date(2_000))
      session.append('image2/job-start', {} as never)

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Luopan report publication clears blank and advances the latest activity time', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000))
      const { ctx, remote, attach } = await harness()
      const session = ctx.sessions.create()
      await attach(session)
      vi.setSystemTime(new Date(2_000))
      session.append('luopan/report-published', {} as never)

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
