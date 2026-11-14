/** Register the logo-removal chip only after the host route answers ready. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { useFilesAsReferences } from '@deepseek-ai/dsh-client-ui-image2/src/client/reference-handoff.ts'
import { LOGO_MAIN_LANGUAGE_KEY } from '@deepseek-ai/dsh-product-pipeline/logo-removal-publication'
import { LOGO_REMOVAL_ORDER, LOGO_REMOVAL_TOOL_ID } from './constants.ts'
import {
  isLogoRemovalDraft, markLogoRemovalDraft, probeLogoRemoval, retryLogoItem,
} from './logo-api.ts'
import { isLogoImage, logoRelativePath, type LogoMaterial } from './logo-files.ts'
import { fetchLogoRemovalStatus } from './logo-status.ts'
import { LogoFolderAttachments } from './LogoFolderAttachments.tsx'
import { LogoRemovalChip } from './LogoRemovalChip.tsx'
import { LogoResultCard } from './LogoResultCard.tsx'
import { logoResultDefinition } from './logo-result-definition.ts'
import { runLogoRemoval, type LogoRunResult, type LogoSubmitProgress } from './logo-submit.ts'

/**
 * Session title for one send.
 * One folder uses its name. Several folders use the first name and the folder count.
 * Loose files, which have no folder segment, use the local month-day and time.
 * @param t - product-pipeline dictionary.
 * @param paths - relative paths of the images that enter the batch.
 * @param now - POSIX milliseconds used when no folder name is available.
 * @returns the session title.
 */
export function logoSessionTitle(
  t: TranslateNS<'productPipeline'>, paths: readonly string[], now: number,
): string {
  const folders: string[] = []
  for (const relativePath of paths) {
    const slash = relativePath.indexOf('/')
    if (slash <= 0) continue
    const folder = relativePath.slice(0, slash)
    if (!folders.includes(folder)) folders.push(folder)
  }
  const count = paths.length
  const first = folders[0]
  if (folders.length === 1 && first !== undefined) return t('logo.sessionTitle.folder', { folder: first, count })
  if (folders.length > 1 && first !== undefined) {
    return t('logo.sessionTitle.folders', { folder: first, folders: folders.length, count })
  }
  const date = new Date(now)
  const when = `${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return t('logo.sessionTitle.when', { when, count })
}

function workspaceIdFor(ctx: Context, sessionId: string): WorkspaceId | undefined {
  try {
    const items = ctx.get('workspaces').list.getSnapshot().items
    return items.find(item => item.sessionIds.some(id => id === sessionId))?.workspaceId
  } catch (error: unknown) {
    // Logo removal still opens a session when the workspace list is not mounted.
    void error
    return undefined
  }
}

function mirrorMainLocale(ctx: Context): void {
  let locale: { getSnapshot?: () => { active?: string }; subscribe?: (listener: () => void) => () => void } | undefined
  try {
    locale = ctx.get('locale')
  } catch (error: unknown) {
    // The progress page then uses the lang query and the browser language.
    void error
    return
  }
  if (locale?.getSnapshot === undefined || locale.subscribe === undefined) return
  const write = (): void => {
    const active = locale?.getSnapshot?.().active
    if (typeof active !== 'string' || active.length === 0) return
    try {
      localStorage.setItem(LOGO_MAIN_LANGUAGE_KEY, active)
    } catch (error: unknown) {
      // Private mode keeps the lang query on the progress link.
      void error
    }
  }
  write()
  ctx.effect(() => locale?.subscribe?.(write) ?? (() => undefined), 'logo-removal: main locale mirror')
}

/**
 * Register the result card immediately, then the composer chip when HEAD returns 200.
 * A late resolution after unload is ignored.
 * @param ctx - browser plugin context.
 * @param t - product-pipeline dictionary.
 * @param fetchImpl - `fetch` used for the availability probe. Defaults to the page fetch.
 * @returns after the probe settles. The chip is registered only when the probe is available.
 */
export function startLogoRemoval(
  ctx: Context,
  t: TranslateNS<'productPipeline'>,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<void> {
  mirrorMainLocale(ctx)
  ctx.effect(() => ctx.uiConversation.events.register(logoResultDefinition), 'logo-removal: result node')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'logo-removal-result', locale: 'productPipeline',
    inject: (sessionId: SessionId) => ({
      sessionId,
      language: () => activeLocale(ctx),
      readStatus: (batchId: string, signal: AbortSignal) => fetchLogoRemovalStatus(globalThis.fetch.bind(globalThis), batchId, signal),
      retryItem: (batchId: string, itemId: string, signal: AbortSignal) =>
        retryLogoItem(globalThis.fetch.bind(globalThis), batchId, itemId, signal),
      sendToImage2: (fileName: string, url: string) => stageFinishedImage(ctx, sessionId, fileName, url),
    }),
  }, LogoResultCard))
  const abort = new AbortController()
  ctx.effect(() => () => { abort.abort() }, 'logo-removal: availability')
  return probeLogoRemoval(fetchImpl, abort.signal).then((probe) => {
    if (abort.signal.aborted || !probe.available) return
    registerLogoComposer(ctx, t, probe.maxImages)
  })
}

function registerLogoComposer(ctx: Context, t: TranslateNS<'productPipeline'>, maxImages: number): void {
  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left',
      id: LOGO_REMOVAL_TOOL_ID,
      order: LOGO_REMOVAL_ORDER,
      locale: 'productPipeline',
      label: () => t('logo.chip'),
      inject: (sessionId: SessionId) => ({
        maxImages,
        setFocus: (focused: string | null) => {
          ctx.conversation.toolFocus.set(sessionId, focused, { hidesModelSeat: focused === LOGO_REMOVAL_TOOL_ID })
        },
        registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
          ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
        materials: (ids: readonly DraftAttachmentId[]): LogoMaterial[] =>
          ctx.conversation.resolveDraftAttachments(ids).flatMap((attachment) => {
            if (attachment.kind !== 'file' || !isLogoRemovalDraft(attachment.file) || !isLogoImage(attachment.file)) return []
            return [{ id: attachment.id, file: attachment.file, relativePath: logoRelativePath(attachment.file) }]
          }),
        createDrafts: (files: readonly File[]) => files.flatMap((file) => {
          markLogoRemovalDraft(file)
          return ctx.conversation.createDrafts(sessionId, [file], { upload: 'manual', kind: 'file' }).map(draft => draft.id)
        }),
        releaseDrafts: (ids: readonly DraftAttachmentId[]) => {
          for (const id of ids) ctx.conversation.releaseDraftAttachment(id)
        },
        run: async (files: readonly LogoMaterial[], signal: AbortSignal, onProgress?: (progress: LogoSubmitProgress) => void) => {
          const images = files.filter(material => isLogoImage(material.file))
          if (images.length === 0) return { kind: 'error' as const, text: t('logo.folder.empty') }
          if (images.length > maxImages) return { kind: 'error' as const, text: t('logo.tooMany', { max: maxImages }) }
          let result: LogoRunResult | undefined
          try {
            signal.throwIfAborted()
            const workspaceId = workspaceIdFor(ctx, sessionId)
            const target = await ctx.sessions.create(workspaceId === undefined ? {} : { workspaceId })
            result = await ctx.sessions.using(target, { source: 'controllerOperation' }, async (reference) => {
              reference.binding.session.engage()
              const renamed = await reference.binding.session.rename(logoSessionTitle(t, images.map(image => image.relativePath), Date.now()))
              if (!renamed.ok) throw new Error(renamed.error.message)
              const submitted = await runLogoRemoval({
                files: images, sessionId: target, maxImages, signal, post: globalThis.fetch.bind(globalThis),
                ...(onProgress === undefined ? {} : { onProgress }),
              })
              if (submitted.ok) ctx.uiWorkspace.openSession(target)
              return submitted
            })
          } catch (error: unknown) {
            return { kind: 'error' as const, text: t('logo.failed', { reason: error instanceof Error ? error.message : '' }) }
          }
          if (result === undefined) return { kind: 'error' as const, text: t('logo.batch.host') }
          if (result.ok) return { kind: 'success' as const }
          if (result.reason === 'coded') return { kind: 'error' as const, text: codedFailure(t, result.code, result.limit ?? maxImages) }
          if (result.reason === 'failed') return { kind: 'error' as const, text: t('logo.batch.host') }
          if (result.reason === 'too-many') return { kind: 'error' as const, text: t('logo.tooMany', { max: result.max }) }
          if (result.reason === 'empty') return { kind: 'error' as const, text: t('logo.folder.empty') }
          if (result.reason === 'http') {
            return { kind: 'error' as const, text: t('logo.failed', { reason: t('logo.http', { status: result.status }) }) }
          }
          if (result.reason === 'rejected') {
            return { kind: 'error' as const, text: t('logo.failed', { reason: t('logo.rejected') }) }
          }
          if (result.reason === 'unopened') {
            return { kind: 'error' as const, text: t('logo.failed', { reason: t('logo.unopened') }) }
          }
          if (result.reason === 'transport') {
            return { kind: 'error' as const, text: t('logo.failed', { reason: t('logo.transport') }) }
          }
          return { kind: 'error' as const, text: t('logo.batch.host') }
        },
        hooks: { toolFocus: ctx.conversation.toolFocus.storeFor(sessionId) },
      }),
    }, LogoRemovalChip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release(LOGO_REMOVAL_TOOL_ID)
    }
  })
  ctx.slots.inject('conversation.input.attachments.presentation', () => ctx.slots.register({
    name: 'conversation.input.attachments.presentation',
    locale: 'productPipeline',
    select: owner => owner.attachments.some(attachment => attachment.kind === 'file' && isLogoRemovalDraft(attachment.file)) ? true : null,
  }, LogoFolderAttachments))
}

function activeLocale(ctx: Context): string {
  try {
    const locale = ctx.get('locale') as { getSnapshot?: () => { active?: string } } | undefined
    const active = locale?.getSnapshot?.().active
    return typeof active === 'string' && active.length > 0 ? active : 'zh'
  } catch (error: unknown) {
    // A missing locale service keeps the card in Chinese.
    void error
    return 'zh'
  }
}

function codedFailure(t: TranslateNS<'productPipeline'>, code: string, limit: number): string {
  if (code === 'too-many-images') return t('logo.tooMany', { max: limit })
  if (code === 'too-large') return t('logo.batch.tooLarge')
  if (code === 'duplicate-file') return t('logo.batch.duplicate')
  if (code === 'already-submitted') return t('logo.batch.submitted')
  if (code === 'needs-confirm') return t('logo.batch.uncertain')
  if (code === 'not-found') return t('logo.batch.missing')
  if (code === 'not-ready') return t('logo.batch.notReady')
  if (code === 'stopping') return t('logo.batch.stopping')
  if (code === 'invalid-request') return t('logo.batch.invalid')
  return t('logo.batch.host')
}

async function stageFinishedImage(ctx: Context, sessionId: SessionId, fileName: string, url: string): Promise<boolean> {
  try {
    const response = await fetch(url)
    if (!response.ok) return false
    const blob = await response.blob()
    const type = blob.type.length > 0 ? blob.type : 'image/png'
    return useFilesAsReferences(ctx, sessionId, [new File([blob], fileName, { type })])
  } catch (error: unknown) {
    // A failed read leaves the composer unchanged.
    void error
    return false
  }
}
