import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
/** Direct composer lifecycle regressions over real slots, focus, and Send orchestration. */
import type { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ComposerSubmitInterceptor } from '../src/client/input/submit-interceptors.ts'
import { ComposerBlockRegistry } from '../src/client/input/blocks.ts'
import { InputHub } from '../src/client/input/hub.ts'
import { ConversationController } from '../src/client/service.ts'
import { zh } from '../src/client/locales.ts'

/**
 * Exercise a direct tool's production apply and disposal with a simulated Host.
 * @param apply - the browser plugin's production registration function.
 * @param id - its input entry id.
 */
export function directToolLifecycleTests(apply: (ctx: Context) => void, id: string): void {
  describe(`${id} unload lifecycle`, () => {
    async function bench() {
      const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('external network forbidden'))
      onTestFinished(() => { fetch.mockRestore() })
      const runtime = await SlotTestRuntime.create()
      onTestFinished(() => runtime.dispose())
      const locale = new LocaleRuntime(runtime.ctx)
      runtime.ctx.provide('locale', locale)
      runtime.slots.installLocale(locale)
      runtime.ctx.provide('uiConversation', { events: { register: () => () => {} } } as never)
      runtime.ctx.provide('inputTriggers', { registerSource: () => () => {}, sessionOf: () => undefined } as never)
      const generate = vi.fn(async () => { throw new Error('media provider forbidden') })
      runtime.remote.provideNamespaces({ image2: { generate }, videoGeneration: { generate } })
      const prompt = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, value: { accepted: true as const } }))
      const beginSubmission = vi.fn(() => ({ requestId: 'lifecycle-send' as never, abandon: vi.fn() }))
      await runtime.sessions.add({ id: 's1', session: { prompt, beginSubmission } })
      const sessionId = 's1' as SessionId
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const hub = new InputHub(runtime.ctx, makeTranslate(zh))
      await runtime.mount({ inject: ['slots'], apply: (ctx: Context) => {
        new ConversationController(ctx, {
          input: hub, blocks: new ComposerBlockRegistry(), maxConcurrentFileUploads: createSnapshotStore(2),
        })
      } })
      const conversation = runtime.ctx.get('conversation') as ConversationController
      const shell = hub.shellFor(runtime.sessions.binding(sessionId)!)
      await runtime.declare({ 'conversation.input.left': { kind: 'list', scope: 'session' } })
      const handler = vi.fn(async () => ({ kind: 'success' as const }))
      let select: (() => void) | undefined
      const plugin = await runtime.mount({
        inject: ['slots', 'locale', 'conversation', 'sessions', 'remote', 'uiConversation', 'inputTriggers'],
        apply: (ctx: Context) => {
          apply(ctx)
          // The renderer normally owns this component's interceptor subscription.
          ctx.slots.inject('conversation.input.left', () => {
            const entry = runtime.slots.entries('conversation.input.left').find(item => item.options.id === id)
            if (entry?.inject === undefined) throw new Error('direct tool input entry missing')
            const seats = (entry.inject as (sessionId: SessionId) => object)(sessionId) as {
              registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
              setFocus: (id: string | null) => void
            }
            select = () => { seats.setFocus(id) }
            return seats.registerSubmitInterceptor(handler)
          })
        },
      })
      const gate = Promise.withResolvers<null>()
      const entered = vi.fn()
      const disposeGate = conversation.registerSubmitInterceptor(sessionId, async () => {
        entered()
        return gate.promise
      })
      onTestFinished(disposeGate)
      onTestFinished(() => { gate.resolve(null) })
      if (select === undefined) throw new Error('direct tool focus callback missing')
      select()
      return { runtime, conversation, shell, sessionId, plugin, prompt, beginSubmission, handler, generate, gate, entered, disposeGate }
    }

    for (const withdrawal of ['plugin', 'slot'] as const) {
      it(`rejects a captured request and allows a new ordinary Send after ${withdrawal} withdrawal`, async () => {
        const b = await bench()
        b.shell.setDraft('original direct request')
        expect(b.shell.snapshot.draft).toBe('original direct request')
        expect(b.runtime.sessions.binding(b.sessionId)).toBeDefined()
        b.shell.submit()
        // Send owns the draft only after the attempt settles, so a gated attempt leaves it in view.
        expect(b.shell.snapshot.draft).toBe('original direct request')
        await vi.waitFor(() => { expect(b.entered).toHaveBeenCalledOnce() })
        if (withdrawal === 'plugin') await b.plugin.dispose()
        else { b.runtime.root.release(); await b.runtime.flush() }
        expect(b.runtime.slots.entries('conversation.input.left')).toEqual([])
        expect(b.conversation.toolFocus.storeFor(b.sessionId).getSnapshot()).toBeNull()
        expect(b.conversation.toolFocus.modelSeatHiddenFor(b.sessionId).getSnapshot()).toBe(false)
        b.gate.resolve(null)
        await vi.waitFor(() => {
          expect(b.shell.notices.getSnapshot()).toMatchObject({ level: 'error', text: zh['error.composerToolChanged'] })
          expect(b.shell.snapshot.draft).toBe('original direct request')
        })
        expect(b.prompt).not.toHaveBeenCalled()
        expect(b.beginSubmission).not.toHaveBeenCalled()
        expect(b.handler).not.toHaveBeenCalled()
        b.disposeGate()
        b.shell.setDraft('ordinary after unload')
        b.shell.submit()
        await vi.waitFor(() => { expect(b.prompt).toHaveBeenCalledOnce() })
        expect(b.prompt.mock.calls[0]).toEqual([
          [{ type: 'text', text: 'ordinary after unload' }], 'queue', expect.any(AbortSignal), 'lifecycle-send', undefined,
        ])
        expect(b.generate).not.toHaveBeenCalled()
      })

      it(`preserves another entry's new focus during ${withdrawal} withdrawal`, async () => {
        const b = await bench()
        b.shell.setDraft('original direct request')
        b.shell.submit()
        await vi.waitFor(() => { expect(b.entered).toHaveBeenCalledOnce() })
        await b.runtime.mount({ inject: ['conversation'], apply: (ctx: Context) => {
          ctx.conversation.toolFocus.set(b.sessionId, 'new-plugin', {
            hidesModelSeat: true, promptToolFeature: 'new_feature',
          })
        } })
        if (withdrawal === 'plugin') await b.plugin.dispose()
        else { b.runtime.root.release(); await b.runtime.flush() }
        expect(b.runtime.slots.entries('conversation.input.left')).toEqual([])
        expect(b.conversation.toolFocus.storeFor(b.sessionId).getSnapshot()).toBe('new-plugin')
        expect(b.conversation.toolFocus.modelSeatHiddenFor(b.sessionId).getSnapshot()).toBe(true)
        expect(b.conversation.toolFocus.promptToolFeatureFor(b.sessionId)).toBe('new_feature')
        b.gate.resolve(null)
        await vi.waitFor(() => { expect(b.shell.snapshot.draft).toBe('original direct request') })
        expect(b.prompt).not.toHaveBeenCalled()
        expect(b.handler).not.toHaveBeenCalled()
        expect(b.conversation.toolFocus.storeFor(b.sessionId).getSnapshot()).toBe('new-plugin')
      })
    }
  })
}
