/** Register the logo-removal chip only after the host route answers ready. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { LOGO_REMOVAL_ORDER, LOGO_REMOVAL_TOOL_ID } from './constants.ts'
import { isLogoRemovalDraft, markLogoRemovalDraft, probeLogoRemoval } from './logo-api.ts'
import { isLogoImage, logoRelativePath, type LogoMaterial } from './logo-files.ts'
import { fetchLogoRemovalStatus } from './logo-status.ts'
import { LogoFolderAttachments } from './LogoFolderAttachments.tsx'
import { LogoRemovalChip } from './LogoRemovalChip.tsx'
import { LogoResultCard } from './LogoResultCard.tsx'
import { logoResultDefinition } from './logo-result-definition.ts'
import { runLogoRemoval, type LogoSubmitProgress } from './logo-submit.ts'

/** Zero-padded month-day of a POSIX timestamp, e.g. 2026-11-13 → `1113`. */
function monthDay(now: number): string {
  const date = new Date(now)
  return `${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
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
  ctx.effect(() => ctx.uiConversation.events.register(logoResultDefinition), 'logo-removal: result node')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'logo-removal-result', locale: 'productPipeline',
    inject: () => ({
      readStatus: (batchId: string, signal: AbortSignal) => fetchLogoRemovalStatus(globalThis.fetch.bind(globalThis), batchId, signal),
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
          let result
          try {
            signal.throwIfAborted()
            const target = await ctx.sessions.create({})
            result = await ctx.sessions.using(target, { source: 'controllerOperation' }, async (reference) => {
              const renamed = await reference.binding.session.rename(t('logo.sessionTitle', { date: monthDay(Date.now()) }))
              if (!renamed.ok) return { ok: false, reason: 'failed', detail: renamed.error.message } as const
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
          if (result.ok) return { kind: 'success' as const }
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
          return { kind: 'error' as const, text: t('logo.failed', { reason: result.detail }) }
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
