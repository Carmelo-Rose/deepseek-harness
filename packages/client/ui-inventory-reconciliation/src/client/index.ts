/** Browser entry that claims dropped workbooks and records each reconciliation. */
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom, uiActionTarget } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerSubmitInterceptor, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { InventoryRunId } from '../types.ts'
import { formatInventoryCommand, INVENTORY_COMMAND } from '../command.ts'
import { Config, INVENTORY_CONFIG_GLOBAL } from '../config.ts'
import { InventoryActivityCard, InventoryCommandCard, type InventoryActivityInjected } from './ActivityCard.tsx'
import { InventoryChip, type InventoryChipInjected } from './Chip.tsx'
import { createInventoryActivities } from './activity.ts'
import { INVENTORY_REFERENCE_SOURCE, INVENTORY_TOOL_ID } from './constants.ts'
import { inventoryDefinition } from './definition.ts'
import { inventoryFailure } from './failure.ts'
import { InventoryWorkbookError, type InventoryRunResult } from './protocol.ts'
import { isInventoryWorkbook } from './archive.ts'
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
  const recordUiAction = uiActionRecorderFrom(ctx)
  const global = globalThis as { [INVENTORY_CONFIG_GLOBAL]?: unknown }
  const config = Config(global[INVENTORY_CONFIG_GLOBAL] ?? {})
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-inventory-reconciliation: dictionaries')
  const t = ctx.locale.bind(NS)
  const activities = createInventoryActivities((file, signal) => runInventory(file, config, signal))
  const staged = new Map<SessionIdOf, { id: InventoryRunId; file: File }[]>()
  const findFile = (ref: string) => {
    for (const [sessionId, entries] of staged) {
      const entry = entries.find(item => item.id === ref)
      if (entry !== undefined) return [sessionId, entry] as const
    }
    return undefined
  }
  const workbookName = (file: File): boolean => /\.xlsx$/iu.test(file.name)
  let stagingDepth = 0
  let reconciling = false
  let watch = (_sessionId: SessionIdOf): void => {}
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
        if (found === undefined) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(t('error.selectAgain'))
        if (ctx.conversation.toolFocus.storeFor(found[0]).getSnapshot() !== INVENTORY_TOOL_ID) {
          throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(t('error.modeChanged'))
        }
        return found[1].file.name
      },
    },
  }), 'ui-inventory-reconciliation: workbook reference')
  const stage = (sessionId: SessionIdOf, files: readonly File[], selection: () => TokenSpan): void => {
    stagingDepth += 1
    try {
      watch(sessionId)
      recordUiAction('inventory-reconciliation', 'reconcile')
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined || files.length === 0) return
      const input = ctx.conversation.input.for(binding.ctx)
      if (input.state.getSnapshot().phase !== 'plain') return
      if (files.some(file => !workbookName(file))) {
        input.notify('error', t('error.attachments'))
        return
      }
      const current = staged.get(sessionId) ?? []
      if (current.length + files.length > config.maxWorkbooks) {
        input.notify('error', t('error.tooMany', { limit: config.maxWorkbooks }))
        return
      }
      const added: { id: InventoryRunId; file: File }[] = []
      for (const file of files) {
        const id = randomUUID() as InventoryRunId
        const inserted = input.insertReference({
          source: INVENTORY_REFERENCE_SOURCE, ref: id, label: file.name, appearance: 'file', clipboardText: file.name,
        }, selection())
        if (!inserted) break
        added.push({ id, file })
      }
      if (added.length !== files.length) {
        const addedIds = new Set<string>(added.map(entry => entry.id))
        if (addedIds.size > 0) input.removeReferences(reference => addedIds.has(reference.ref))
        input.notify('error', t('error.selectAgain'))
        return
      }
      staged.set(sessionId, [...current, ...added])
      ctx.conversation.toolFocus.set(sessionId, INVENTORY_TOOL_ID, { hidesModelSeat: true })
    } finally {
      stagingDepth -= 1
    }
  }
  const clear = (sessionId: SessionIdOf): void => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding !== undefined) {
      ctx.conversation.input.for(binding.ctx).removeReferences(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    }
    staged.delete(sessionId)
    activities.forSession(sessionId).cancel()
    if (ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() === INVENTORY_TOOL_ID) {
      ctx.conversation.toolFocus.set(sessionId, null)
    }
  }
  const reconcile = (sessionId: SessionIdOf): void => {
    if (stagingDepth > 0 || reconciling) return
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return
    const input = ctx.conversation.input.for(binding.ctx)
    const snapshot = input.state.getSnapshot()
    if (snapshot.phase !== 'plain') return
    const focused = ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() === INVENTORY_TOOL_ID
    const hasWorkbook = snapshot.occurrences.some(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    if (focused === hasWorkbook) return
    reconciling = true
    try { clear(sessionId) } finally { reconciling = false }
  }
  const stopped = (sessionId: SessionIdOf, signal: AbortSignal): boolean =>
    signal.aborted || ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== INVENTORY_TOOL_ID
  const intake = new Map<SessionIdOf, Promise<void>>()
  const submit = (sessionId: SessionIdOf): ComposerSubmitInterceptor => async (request) => {
    if (intake.has(sessionId)) return { kind: 'error', text: t('intake.pending') }
    if (request.composerFocus?.id !== INVENTORY_TOOL_ID) return null
    if (ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== INVENTORY_TOOL_ID) {
      return { kind: 'error', text: t('error.modeChanged') }
    }
    const references = request.references.filter(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    if (request.references.length !== references.length) return { kind: 'error', text: t('error.extraText') }
    const entries = staged.get(sessionId) ?? []
    const selected: File[] = []
    for (const reference of references) {
      const entry = entries.find(item => item.id === reference.ref)
      if (entry === undefined) return { kind: 'error', text: t('error.selectAgain') }
      selected.push(entry.file)
    }
    const attachments = request.attachmentIds.length === 0
      ? []
      : ctx.conversation.resolveDraftAttachments(request.attachmentIds)
    if (attachments.length !== request.attachmentIds.length) return { kind: 'error', text: t('error.selectAgain') }
    if (attachments.some(attachment => !workbookName(attachment.file))) {
      return { kind: 'error', text: t('error.attachments') }
    }
    const files = [...selected, ...attachments.map(attachment => attachment.file)]
    if (files.length === 0) return { kind: 'error', text: t('error.selectAgain') }
    if (files.length > config.maxWorkbooks) return { kind: 'error', text: t('error.tooMany', { limit: config.maxWorkbooks }) }
    let cursor = 0
    let outside = ''
    for (const reference of references) {
      outside += request.draftText.slice(cursor, reference.offset)
      cursor = reference.offset + reference.length
    }
    if ((outside + request.draftText.slice(cursor)).trim() !== '') return { kind: 'error', text: t('error.extraText') }
    request.signal.throwIfAborted()
    const activity = activities.forSession(sessionId)
    const save = async (args: string) => {
      try {
        const outcome = await ctx.remote.commands.execute(sessionId, `/${INVENTORY_COMMAND} ${args}`, [])
        if (!outcome.ok) return undefined
        const execution = outcome.value
        if (execution === undefined || execution.result.kind !== 'success') return undefined
        return execution.commandId
      } catch (_error) {
        return undefined
      }
    }
    for (const file of files) {
      if (stopped(sessionId, request.signal)) {
        activity.cancel()
        return { kind: 'error', text: t('cancelled') }
      }
      let calculated: InventoryRunResult
      try {
        calculated = await activity.calculate(file, request.signal)
      } catch (error: unknown) {
        if (stopped(sessionId, request.signal)) {
          activity.cancel()
          return { kind: 'error', text: t('cancelled') }
        }
        const saved = await save(formatInventoryCommand({
          filename: file.name.replace(/[\r\n]/gu, ' '), failure: inventoryFailure(error),
        }))
        if (saved === undefined) return { kind: 'error', text: t('error.record') }
        continue
      }
      if (stopped(sessionId, request.signal)) {
        activity.cancel()
        return { kind: 'error', text: t('cancelled') }
      }
      const filename = file.name.replace(/[\r\n]/gu, ' ')
      const saved = await save(formatInventoryCommand({ filename, summary: calculated.summary }))
      if (saved === undefined) return { kind: 'error', text: t('error.record') }
      activity.complete(saved, filename, calculated)
    }
    for (const id of request.attachmentIds) ctx.conversation.releaseDraftAttachment(id)
    staged.delete(sessionId)
    ctx.conversation.toolFocus.set(sessionId, null)
    return { kind: 'success' }
  }
  ctx.effect(() => {
    const watched = new Map<SessionIdOf, () => void>()
    const queued = new Set<SessionIdOf>()
    const scheduleReconcile = (sessionId: SessionIdOf): void => {
      if (queued.has(sessionId)) return
      queued.add(sessionId)
      queueMicrotask(() => {
        queued.delete(sessionId)
        reconcile(sessionId)
      })
    }
    watch = (sessionId) => {
      if (watched.has(sessionId)) return
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return
      const input = ctx.conversation.input.for(binding.ctx)
      const focus = ctx.conversation.toolFocus.storeFor(sessionId)
      const stopInput = input.state.subscribe(() => { scheduleReconcile(sessionId) })
      const stopFocus = focus.subscribe(() => { scheduleReconcile(sessionId) })
      const stopSubmit = ctx.conversation.registerSubmitInterceptor(sessionId, submit(sessionId))
      watched.set(sessionId, () => {
        stopInput()
        stopFocus()
        stopSubmit()
      })
    }
    const sync = (): void => {
      const live = new Set(ctx.sessions.list.getSnapshot().ids)
      for (const sessionId of live) watch(sessionId)
      for (const [sessionId, dispose] of watched) {
        if (!live.has(sessionId)) {
          dispose()
          watched.delete(sessionId)
          intake.delete(sessionId)
        }
      }
    }
    const stopList = ctx.sessions.list.subscribe(sync)
    sync()
    const stopClaim = ctx.conversation.registerFileIntakeClaim((sessionId, files) => {
      if (files.length === 0 || files.some(file => !workbookName(file))) return false
      const focus = ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()
      if (focus !== null && focus !== INVENTORY_TOOL_ID) return false
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return false
      const input = ctx.conversation.input.for(binding.ctx)
      if (input.state.getSnapshot().phase !== 'plain') return false
      // A pick can precede the user's text. Classify the workbook independently
      // of typing order, preserving batch order and keeping inventory bytes local.
      watch(sessionId)
      const owner = watched.get(sessionId)
      if (owner === undefined) return false
      const live = () => watched.get(sessionId) === owner && ctx.sessions.binding(sessionId) !== undefined
      const previous = intake.get(sessionId) ?? Promise.resolve()
      const pending: Promise<void> = previous.then(async () => {
        if (!live()) return
        const kinds = new Set<boolean>()
        for (const file of files) {
          kinds.add(await isInventoryWorkbook(file, config.maxFileBytes))
          if (!live()) return
        }
        const currentFocus = ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()
        if (input.state.getSnapshot().phase !== 'plain' || (currentFocus !== null && currentFocus !== INVENTORY_TOOL_ID)) {
          input.notify('error', t('error.modeChanged'))
          return
        }
        if (kinds.size > 1 || (currentFocus === INVENTORY_TOOL_ID && kinds.has(false))) {
          input.notify('error', t('intake.mixed'))
          return
        }
        if (kinds.has(true)) {
          if (input.state.getSnapshot().attachmentIds.length > 0) {
            input.notify('error', t('intake.mixed'))
            return
          }
          stage(sessionId, files, () => input.captureInsertion())
          return
        }
        const drafts = ctx.conversation.createDrafts(sessionId, files, { kind: 'file' })
        if (!input.addAttachments(drafts.map(draft => draft.id))) {
          ctx.conversation.releaseDraftAttachments(drafts)
          input.notify('error', t('error.selectAgain'))
        }
      }).catch((error: unknown) => {
        if (live()) input.notify('error', t(error instanceof InventoryWorkbookError && error.code === 'tooLarge'
          ? 'error.tooLarge' : 'error.invalidWorkbook'))
      }).finally(() => {
        if (intake.get(sessionId) === pending) intake.delete(sessionId)
      })
      intake.set(sessionId, pending)
      return true
    })
    return () => {
      stopList()
      stopClaim()
      for (const dispose of watched.values()) dispose()
      watched.clear()
      intake.clear()
      watch = () => {}
    }
  }, 'ui-inventory-reconciliation: workbook intake')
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
    focusedOnly: true,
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
      download: (id) => {
        recordUiAction('inventory-reconciliation', 'download', uiActionTarget(id))
        download(id)
      } }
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
