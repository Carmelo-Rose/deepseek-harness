/** Browser entry for the local inventory reconciliation composer chip. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerSubmitInterceptor, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { InventoryRunId } from '../types.ts'
import { INVENTORY_COMMAND } from '../command.ts'
import { Config, INVENTORY_CONFIG_GLOBAL } from '../config.ts'
import { InventoryActivityCard, InventoryCommandCard, type InventoryActivityInjected } from './ActivityCard.tsx'
import { InventoryChip, type InventoryChipInjected } from './Chip.tsx'
import { createInventoryActivities } from './activity.ts'
import { INVENTORY_REFERENCE_SOURCE, INVENTORY_TOOL_ID } from './constants.ts'
import { inventoryDefinition } from './definition.ts'
import { failureText, inventoryFailure } from './failure.ts'
import { de, en, es, fr, ja, pt, ru, zh } from './locales.ts'
import { runInventory } from './run.ts'

const NS = 'inventoryReconciliation'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale', 'conversation', 'inputTriggers', 'sessions', 'uiConversation', 'remote', 'remote.commands']

/**
 * Register the localized chip and page-local conversation activities.
 * @param ctx - browser context with slots and locale.
 */
export function apply(ctx: Context): void {
  const global = globalThis as { [INVENTORY_CONFIG_GLOBAL]?: unknown }
  const config = Config(global[INVENTORY_CONFIG_GLOBAL] ?? {})
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-inventory-reconciliation: dictionaries')
  const t = ctx.locale.bind(NS)
  const activities = createInventoryActivities((file, signal) => runInventory(file, config, signal))
  const staged = new Map<SessionIdOf, { id: InventoryRunId; file: File }>()
  const findFile = (ref: string) => [...staged.entries()].find(([, entry]) => entry.id === ref)
  ctx.effect(() => ctx.inputTriggers.registerSource({
    trigger: '@',
    name: INVENTORY_REFERENCE_SOURCE,
    candidates: () => Promise.resolve([]),
    onPick: () => undefined,
    codec: {
      clipboardText: ref => findFile(ref)?.[1].file.name ?? '',
      // oxlint-disable-next-line typescript/require-await -- async keeps a rejected serialize a rejection, not a synchronous throw.
      serialize: async (ref, signal) => {
        signal.throwIfAborted()
        const found = findFile(ref)
        if (found === undefined) throw new Error(t('error.selectAgain'))
        if (ctx.conversation.toolFocus.storeFor(found[0]).getSnapshot() !== INVENTORY_TOOL_ID) {
          throw new Error(t('error.modeChanged'))
        }
        return found[1].file.name
      },
    },
  }), 'ui-inventory-reconciliation: workbook reference')
  const stage = (sessionId: SessionIdOf, file: File, selection: () => TokenSpan): void => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return
    const input = ctx.conversation.input.for(binding.ctx)
    if (input.state.getSnapshot().phase !== 'plain') return
    const id = randomUUID() as InventoryRunId
    const previous = staged.get(sessionId)
    staged.set(sessionId, { id, file })
    const inserted = input.insertReference({
      source: INVENTORY_REFERENCE_SOURCE, ref: id, label: file.name, appearance: 'file', clipboardText: file.name,
    }, selection())
    if (!inserted) {
      if (previous === undefined) staged.delete(sessionId)
      else staged.set(sessionId, previous)
      return
    }
    input.removeReferences(reference => reference.source === INVENTORY_REFERENCE_SOURCE && reference.ref !== id)
    activities.forSession(sessionId).dispose()
    ctx.conversation.toolFocus.set(sessionId, INVENTORY_TOOL_ID, { hidesModelSeat: true })
  }
  const clear = (sessionId: SessionIdOf): void => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding !== undefined) {
      ctx.conversation.input.for(binding.ctx).removeReferences(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    }
    const hadStagedWorkbook = staged.delete(sessionId)
    if (hadStagedWorkbook) activities.forSession(sessionId).dispose()
    if (ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() === INVENTORY_TOOL_ID) {
      ctx.conversation.toolFocus.set(sessionId, null)
    }
  }
  const submit = (sessionId: SessionIdOf): ComposerSubmitInterceptor => async (request) => {
    if (request.composerFocus?.id !== INVENTORY_TOOL_ID) return null
    if (ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== INVENTORY_TOOL_ID) {
      return { kind: 'error', text: t('error.modeChanged') }
    }
    const files = request.references.filter(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    const reference = files.at(0)
    const entry = staged.get(sessionId)
    if (entry === undefined || files.length !== 1 || reference?.ref !== entry.id) {
      return { kind: 'error', text: t('error.selectAgain') }
    }
    if (request.attachmentIds.length > 0) return { kind: 'error', text: t('error.attachments') }
    request.signal.throwIfAborted()
    const hasNote = (request.draftText.slice(0, reference.offset)
      + request.draftText.slice(reference.offset + reference.length)).trim() !== ''
    if (hasNote) return { kind: 'error', text: t('error.extraText') }
    const activity = activities.forSession(sessionId)
    let result
    try {
      result = await activity.calculate(entry.file, request.signal)
    } catch (error: unknown) {
      if (request.signal.aborted || staged.get(sessionId)?.id !== entry.id) return { kind: 'error', text: t('cancelled') }
      return { kind: 'error', text: failureText(inventoryFailure(error), t) }
    }
    if (request.signal.aborted || staged.get(sessionId)?.id !== entry.id
      || ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== INVENTORY_TOOL_ID) {
      activity.dispose()
      return { kind: 'error', text: t('cancelled') }
    }
    const filename = entry.file.name.replace(/[\r\n]/gu, ' ')
    const { debtCount, debtQuantity, shortageQuantity } = result.summary
    const line = `/${INVENTORY_COMMAND} ${JSON.stringify([filename, debtCount, debtQuantity, shortageQuantity])}`
    try {
      const outcome = await ctx.remote.commands.execute(sessionId, line, [])
      if (!outcome.ok || outcome.value?.result.kind !== 'success') {
        return { kind: 'error', text: t('error.record') }
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the command await above can abort after the guard narrowed it.
      if (staged.get(sessionId)?.id === entry.id && !request.signal.aborted) {
        activity.complete(outcome.value.commandId, filename, result)
        staged.delete(sessionId)
        ctx.conversation.toolFocus.set(sessionId, null)
      }
    } catch (_error) {
      return { kind: 'error', text: t('error.record') }
    }
    return { kind: 'success' }
  }
  ctx.effect(() => activities.dispose, 'ui-inventory-reconciliation: local activities')
  ctx.effect(() => () => {
    staged.clear()
    ctx.conversation.toolFocus.release(INVENTORY_TOOL_ID)
  }, 'ui-inventory-reconciliation: staged workbooks')
  ctx.uiConversation.events.register(inventoryDefinition)
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: INVENTORY_TOOL_ID,
    order: 48,
    locale: NS,
    label: () => t('shortcut'),
    inject: (sessionId): InventoryChipInjected => ({
      ...ctx.conversation.composerToolChip(sessionId),
      stage: (file, selection) => { stage(sessionId, file, selection) },
      clear: () => { clear(sessionId) },
      registerSubmitInterceptor: interceptor => ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
      submit: submit(sessionId),
    }),
  }, InventoryChip))
  const injectActivity = (sessionId: SessionIdOf): InventoryActivityInjected => {
    const { source, download } = activities.forSession(sessionId)
    return { hooks: { inventoryActivity: source }, stage: (file, selection) => { stage(sessionId, file, selection) },
      download }
  }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: INVENTORY_TOOL_ID,
    locale: NS,
    inject: injectActivity,
  }, InventoryActivityCard))
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview',
    key: INVENTORY_COMMAND,
    locale: NS,
    inject: injectActivity,
  }, InventoryCommandCard))
}
