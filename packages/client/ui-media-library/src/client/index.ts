/**
 * Client plugin entry for `@deepseek-ai/dsh-client-ui-media-library`.
 * Exposes `ctx.mediaLibrary` and opens the full-page library from the left sidebar.
 * @module @deepseek-ai/dsh-client-ui-media-library/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  MediaAssetId,
  MediaAssetRecord,
  MediaListQuery,
  MediaListResult,
  SaveFromAttachmentRequest,
} from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { readDraggedMediaAsset } from './drag.ts'
import { type LibraryComposerSubmitPayload } from './LibraryComposerIsland.tsx'
import { mediaLibraryLocales } from './locales.ts'
import { MediaLibraryPanel, type MediaLibraryPanelFace } from './MediaLibraryPanel.tsx'
import { MediaLibraryPanelIcon } from './MediaLibraryPanelIcon.tsx'
import { MediaLibraryPickerOverlay, type ActivePickerRequest } from './MediaLibraryPickerOverlay.tsx'
import { MediaLibraryOverlayToast, type MediaLibraryNotice } from './MediaLibraryToast.tsx'
import type { ClientMediaLibraryService, MediaIntakePayload, MediaPickerOptions } from './service.ts'
import { mediaAssetContentUrl, uploadMediaFiles } from './upload.ts'
import {
  createLibraryMentionSource,
  MEDIA_LIBRARY_MENTION_SOURCE,
} from './library-mention-source.ts'
import { VIDEO_GENERATION_TOOL_ID } from './video-subject-source.ts'

export type { ClientMediaLibraryService, MediaIntakePayload, MediaPickerOptions } from './service.ts'
export type { MediaLibraryMessageKey } from './locales.ts'
export { mediaLibraryLocales } from './locales.ts'
export { AssetCard, type AssetCardProps } from './AssetCard.tsx'
export { MediaLibraryPage, type MediaLibraryPageProps } from './MediaLibraryPage.tsx'
export { MediaLibraryTab, type MediaLibraryTabProps } from './MediaLibraryTab.tsx'
export { MediaPickerModal, type MediaPickerModalProps } from './MediaPickerModal.tsx'
export {
  LibraryComposerIsland,
  type LibraryComposerIslandHandle,
  type LibraryComposerIslandProps,
  type LibraryComposerSubmitPayload,
} from './LibraryComposerIsland.tsx'
export {
  MediaLibraryOverlayToast,
  MediaLibraryToast,
  type MediaLibraryNotice,
  type MediaLibraryToastProps,
} from './MediaLibraryToast.tsx'
export {
  getActiveDraggedMediaAsset,
  readDraggedMediaAsset,
  startMediaAssetDrag,
  subscribeActiveMediaDrag,
} from './drag.ts'
export { uploadMediaFiles, mediaAssetContentUrl, type UploadFileOutcome } from './upload.ts'
export {
  createLibraryMentionSource,
  MEDIA_LIBRARY_MENTION_SOURCE,
  type LibraryMentionSourceDeps,
} from './library-mention-source.ts'
export {
  createVideoSubjectSource,
  MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE,
  VIDEO_GENERATION_TOOL_ID,
  type VideoSubjectSourceDeps,
} from './video-subject-source.ts'

/** Sidebar entry and main panel id for the full-page media library. */
export const MEDIA_LIBRARY_PANEL_ID = 'media-library' as MainPanelId

/** Required client services. */
export const inject = ['remote', 'remote.mediaLibrary', 'locale', 'slots', 'layout', 'theme'] as const

async function readRemote<T>(call: Promise<{ ok: true; value: T } | { ok: false }>): Promise<T | undefined> {
  try {
    const result = await call
    return result.ok ? result.value : undefined
  } catch (error: unknown) {
    // Keep the last snapshot when the Host call fails or the socket drops.
    void error
    return undefined
  }
}

function createAssetsObservable(): {
  readonly observable: ObservableSnapshot<readonly MediaAssetRecord[]>
  readonly set: (next: readonly MediaAssetRecord[]) => void
} {
  let current: readonly MediaAssetRecord[] = []
  const listeners = new Set<() => void>()
  return {
    observable: {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    set: (next) => {
      current = next
      for (const listener of listeners) listener()
    },
  }
}

const SUBJECT_ROLE_SET = new Set(['product', 'model', 'logo'])

function createNoticeObservable(): {
  readonly observable: ObservableSnapshot<MediaLibraryNotice | null>
  readonly show: (text: string, tone: MediaLibraryNotice['tone']) => void
  readonly dismiss: () => void
} {
  let current: MediaLibraryNotice | null = null
  let seq = 0
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of listeners) listener()
  }
  return {
    observable: {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    show: (text, tone) => {
      current = { seq: ++seq, text, tone }
      emit()
    },
    dismiss: () => {
      if (current === null) return
      current = null
      emit()
    },
  }
}

/**
 * Mount the client media library service and locale dictionaries.
 * @param ctx - client Cordis context.
 */
export function apply(ctx: Context): void {
  for (const [lang, dict] of Object.entries(mediaLibraryLocales)) {
    ctx.effect(() => ctx.locale.register('media-library', lang, dict), `ui-media-library: locale:${lang}`)
  }

  const assetsState = createAssetsObservable()
  const subjectsState = createAssetsObservable()
  const noticeState = createNoticeObservable()
  const pickerState = createSnapshotStore<ActivePickerRequest | null>(null)
  const panelPickerHandlers = new Map<string, () => void>()
  let pickerSeq = 0
  const t = ctx.locale.bind('media-library')
  const intakeHandlers = new Map<SessionId, (items: readonly MediaIntakePayload[]) => boolean | Promise<boolean>>()
  const remakeModes = new Map<SessionId, 'product' | 'both' | null>()

  const closeActivePicker = (selection: readonly MediaAssetRecord[] | undefined): void => {
    const active = pickerState.getSnapshot()
    if (active === null) return
    pickerState.set(null)
    active.settle(selection)
  }

  ctx.effect(() => () => {
    closeActivePicker(undefined)
  }, 'ui-media-library: picker lifetime')

  const refreshLibraryCache = async (): Promise<void> => {
    try {
      const result = await ctx.remote.mediaLibrary.list({ view: 'all', sort: 'newest', limit: 200 })
      if (result.ok) {
        assetsState.set(result.value.items)
        subjectsState.set(
          result.value.items.filter(
            item => item.kind === 'image' && (item.favorite || item.pinnedSubject || SUBJECT_ROLE_SET.has(item.role)),
          ),
        )
      }
    } catch (error: unknown) {
      // Ignore transient remote errors during startup.
      void error
    }
  }

  const service: ClientMediaLibraryService = {
    assets: assetsState.observable,
    subjects: subjectsState.observable,
    openPicker: (options: MediaPickerOptions = {}) => {
      closeActivePicker(undefined)
      void refreshLibraryCache()
      return new Promise<readonly MediaAssetRecord[] | undefined>((resolve) => {
        const id = ++pickerSeq
        let settled = false
        pickerState.set({
          id,
          options,
          settle: (selection) => {
            if (settled) return
            settled = true
            if (pickerState.getSnapshot()?.id === id) pickerState.set(null)
            resolve(selection)
          },
        })
      })
    },
    saveAttachment: async (input: SaveFromAttachmentRequest) => {
      const res = await ctx.remote.mediaLibrary.saveFromAttachment(input)
      return res.ok ? res.value.item : undefined
    },
    saveFiles: async (entries) => {
      if (entries.length === 0) return
      const grouped = new Map<string, File[]>()
      for (const entry of entries) {
        const key = entry.role ?? 'general'
        const list = grouped.get(key)
        if (list !== undefined) list.push(entry.file)
        else grouped.set(key, [entry.file])
      }
      for (const [roleKey, files] of grouped) {
        try {
          await uploadMediaFiles(files, {
            role: roleKey as MediaAssetRecord['role'],
          })
        } catch (error: unknown) {
          // Background indexing from workflows never fails the caller submission.
          void error
        }
      }
    },
    toggleFavoriteByKey: async (contentKey: string, next?: boolean) => {
      const res = await ctx.remote.mediaLibrary.toggleFavoriteByKey({
        contentKey,
        ...next === undefined ? {} : { favorite: next },
      })
      return res.ok ? res.value.item?.favorite : undefined
    },
    fetchFile: async (asset: MediaAssetRecord, signal?: AbortSignal) => {
      const url = mediaAssetContentUrl(asset, 'original')
      const response = await fetch(url, signal === undefined ? {} : { signal })
      if (!response.ok) {
        throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Failed to fetch media asset (${response.status})`)
      }
      const blob = await response.blob()
      return new File([blob], asset.name, { type: asset.mediaType || blob.type })
    },
    openPanel: (_filter?: Partial<MediaListQuery>) => {
      ctx.layout.selectPanel(MEDIA_LIBRARY_PANEL_ID)
    },
    openSidebarTab: (_sessionId: SessionId, _filter?: Partial<MediaListQuery>) => {
      // Focused via sidebarRightTabs when mounted.
    },
    registerPanelPickerHandler: (panelId, handler) => {
      panelPickerHandlers.set(panelId, handler)
      return () => {
        if (panelPickerHandlers.get(panelId) === handler) panelPickerHandlers.delete(panelId)
      }
    },
    registerIntakeHandler: (sessionId, handler) => {
      intakeHandlers.set(sessionId, handler)
      return () => {
        if (intakeHandlers.get(sessionId) === handler) intakeHandlers.delete(sessionId)
      }
    },
    insertIntoSession: async (sessionId, assets, options) => {
      const handler = intakeHandlers.get(sessionId)
      if (handler === undefined) return
      const payloads: MediaIntakePayload[] = []
      for (const asset of assets) {
        const file = await service.fetchFile(asset)
        payloads.push({
          asset,
          file,
          ...options?.targetSlot === undefined ? {} : { targetSlot: options.targetSlot },
        })
      }
      await handler(payloads)
    },
    readDragAsset: transfer => readDraggedMediaAsset(transfer),
    setSessionSlotMode: (sessionId, mode) => {
      remakeModes.set(sessionId, mode)
      return () => {
        remakeModes.delete(sessionId)
      }
    },
  }

  const panel: MediaLibraryPanelFace = {
    list: query => readRemote<MediaListResult>(ctx.remote.mediaLibrary.list(query)),
    browse: request => readRemote(ctx.remote.mediaLibrary.browse(request)),
    sources: async () => await readRemote(ctx.remote.mediaLibrary.sources()) ?? [],
    collections: async () => await readRemote(ctx.remote.mediaLibrary.listCollections()) ?? [],
    update: async (req) => {
      const res = await readRemote(ctx.remote.mediaLibrary.update(req))
      if (res === undefined) {
        noticeState.show(t('mediaLibrary.toast.error'), 'error')
        return
      }
      if (req.name !== undefined) {
        noticeState.show(t('mediaLibrary.toast.renamed'), 'success')
      } else if (req.pinnedSubject !== undefined) {
        noticeState.show(
          t(req.pinnedSubject ? 'mediaLibrary.toast.pinnedSubject' : 'mediaLibrary.toast.unpinnedSubject'),
          'success',
        )
      }
    },
    remove: async (ids) => {
      const res = await readRemote(ctx.remote.mediaLibrary.removeAssets({ ids }))
      noticeState.show(t(res === undefined ? 'mediaLibrary.toast.error' : 'mediaLibrary.toast.removed'), res === undefined ? 'error' : 'success')
    },
    createCollection: async (name) => {
      const res = await readRemote(ctx.remote.mediaLibrary.createCollection({ name }))
      if (res === undefined) noticeState.show(t('mediaLibrary.toast.error'), 'error')
    },
    importAsset: async (asset) => {
      const res = await readRemote(ctx.remote.mediaLibrary.importFromSource({ sourceId: asset.sourceId, id: asset.id }))
      noticeState.show(t(res === undefined ? 'mediaLibrary.toast.error' : 'mediaLibrary.toast.saved'), res === undefined ? 'error' : 'success')
    },
    toggleFavorite: async (asset) => {
      if (asset.scope !== 'tenant') return
      const next = !(asset.favorite || asset.pinnedSubject)
      const res = await readRemote(ctx.remote.mediaLibrary.update({
        id: asset.id,
        favorite: next,
        pinnedSubject: next,
      }))
      if (res === undefined) noticeState.show(t('mediaLibrary.toast.error'), 'error')
    },
    upload: async (files, options) => {
      const outcomes = await uploadMediaFiles(files, options ?? {})
      if (outcomes.length === 0) return
      const succeeded = outcomes.filter(item => item.ok)
      const failedCount = outcomes.length - succeeded.length
      if (failedCount === outcomes.length) {
        noticeState.show(t('mediaLibrary.toast.uploadFailed'), 'error')
      } else if (failedCount > 0) {
        noticeState.show(t('mediaLibrary.toast.uploadPartial'), 'error')
      } else if (succeeded.every(item => item.deduplicated === true)) {
        noticeState.show(t('mediaLibrary.toast.deduplicated'), 'info')
      } else {
        noticeState.show(t('mediaLibrary.toast.uploaded'), 'success')
      }
    },
    downloadZip: (ids) => {
      const anchor = document.createElement('a')
      anchor.href = `api/media-library/zip?${new URLSearchParams({ ids: ids.join(',') }).toString()}`
      anchor.download = 'media-library.zip'
      anchor.click()
    },
    subscribe: listener => ctx.remote.$on('media-library/changed', () => { listener() }),
    submitComposer: async (payload: LibraryComposerSubmitPayload) => {
      const uiWorkspace = ctx.get('uiWorkspace')
      const sessions = ctx.get('sessions')
      const conversation = ctx.get('conversation')
      if (uiWorkspace === undefined || sessions === undefined || conversation === undefined) return
      try {
        const files = payload.assets.length > 0
          ? await Promise.all(payload.assets.map(asset => service.fetchFile(asset)))
          : []
        const trimmed = payload.text.trim()
        const sessionId = await uiWorkspace.startSession(undefined, {
          fresh: true,
          ...(trimmed.length > 0 ? { prompt: trimmed, clearPreviousDraft: true } : {}),
        })
        if (sessionId === undefined) return
        const liveScope = sessions.scope(sessionId)
        if (liveScope === undefined) return
        if (files.length > 0) {
          const drafts = conversation.createDrafts(sessionId, files, { upload: 'manual' })
          if (drafts.length > 0 && !conversation.input.for(liveScope).addAttachments(drafts.map(item => item.id))) {
            conversation.releaseDraftAttachments(drafts)
            throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Failed to attach media assets to session composer')
          }
        }
        conversation.input.for(liveScope).submit()
      } catch (error: unknown) {
        noticeState.show(t('mediaLibrary.composer.submitFailed'), 'error')
        throw error
      }
    },
  }

  ctx.provide('mediaLibrary', service)
  void refreshLibraryCache()

  ctx.effect(() => ctx.remote.$on('media-library/changed', () => {
    void refreshLibraryCache()
  }), 'ui-media-library: changed')

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: MEDIA_LIBRARY_PANEL_ID,
    locale: 'media-library',
    inject: () => panel,
  }, MediaLibraryPanel))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: MEDIA_LIBRARY_PANEL_ID,
    order: -10,
    label: () => t('mediaLibrary.title'),
    locale: 'media-library',
  }, MediaLibraryPanelIcon))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'media-library.toast',
    inject: () => ({
      hooks: { notice: noticeState.observable },
      dismiss: noticeState.dismiss,
    }),
  }, MediaLibraryOverlayToast))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'media-library.picker',
    locale: 'media-library',
    inject: () => ({
      toggleFavorite: (asset: MediaAssetRecord) => panel.toggleFavorite(asset),
      uploadFiles: async (files: readonly File[]) => { await panel.upload(files) },
      openFullPage: () => { service.openPanel() },
      hooks: {
        request: pickerState,
        assets: assetsState.observable,
      },
    }),
  }, MediaLibraryPickerOverlay))

  const findActiveHistorySessionId = (): SessionId | undefined => {
    const sessions = ctx.get('sessions')
    if (sessions === undefined) return undefined
    for (const summary of Object.values(sessions.list.getSnapshot().byId)) {
      if ((summary.retainedBy.mainView ?? 0) <= 0) continue
      const live = sessions.binding(summary.id)?.session.getSnapshot()
      const hasHistory = live !== undefined
        ? (!live.blank && !live.awaitingFirstTurn) || live.running || live.promptAttempted
        : !summary.blank
      return hasHistory ? summary.id : undefined
    }
    return undefined
  }

  const attachAssetsToSession = async (sessionId: SessionId, assets: readonly MediaAssetRecord[]): Promise<void> => {
    if (assets.length === 0) return
    const sessions = ctx.get('sessions')
    const conversation = ctx.get('conversation')
    if (sessions === undefined || conversation === undefined) return
    try {
      const files = await Promise.all(assets.map(asset => service.fetchFile(asset)))
      const liveScope = sessions.scope(sessionId)
      if (liveScope === undefined) return
      const isVideoFocused = conversation.toolFocus.storeFor(sessionId).getSnapshot() === VIDEO_GENERATION_TOOL_ID
      const isOrdinary = sessions.binding(sessionId)?.session.getSnapshot().subagent === null
      let drafts
      if (isVideoFocused) drafts = conversation.createDrafts(sessionId, files)
      else drafts = conversation.createDrafts(sessionId, files, { upload: isOrdinary ? 'immediate' : 'inline' })
      if (drafts.length === 0) return
      if (!conversation.input.for(liveScope).addAttachments(drafts.map(item => item.id))) {
        conversation.releaseDraftAttachments(drafts)
        return
      }
      noticeState.show(t('mediaLibrary.toast.inserted'), 'success')
    } catch (error: unknown) {
      void error
      noticeState.show(t('mediaLibrary.toast.insertFailed'), 'error')
    }
  }

  ctx.effect(() => ctx.on('sidebar/panel-activate', (id) => {
    if (id !== MEDIA_LIBRARY_PANEL_ID) return undefined
    const activePanelId = ctx.layout.panelInfo.getSnapshot().activePanelId ?? null
    if (activePanelId !== null) {
      const handler = panelPickerHandlers.get(activePanelId)
      if (handler === undefined) return undefined
      handler()
      return true
    }
    const historySessionId = findActiveHistorySessionId()
    if (historySessionId === undefined) return undefined
    void service.openPicker({
      title: t('mediaLibrary.title'),
      multiple: true,
      confirmLabel: t('mediaLibrary.picker.insertToSession'),
    }).then((picked) => {
      if (picked !== undefined && picked.length > 0) {
        void attachAssetsToSession(historySessionId, picked)
      }
    })
    return true
  }), 'ui-media-library: contextual sidebar open')

  ctx.inject(['inputTriggers', 'conversation', 'sessions'], (scope) => {
    const stagedDrafts = new Map<string, DraftAttachmentId>()
    const pendingAttaches = new Map<string, Promise<void>>()
    const attachKey = (sessionId: SessionId, assetId: MediaAssetId): string => `${String(sessionId)}:${String(assetId)}`

    const attachAsset = (sessionId: SessionId, asset: MediaAssetRecord): void => {
      const key = attachKey(sessionId, asset.id)
      const actx = scope.sessions.scope(sessionId)
      if (actx === undefined) return
      const existingDraftId = stagedDrafts.get(key)
      if (existingDraftId !== undefined && scope.conversation.input.for(actx).state.getSnapshot().attachmentIds.includes(existingDraftId)) {
        return
      }
      if (pendingAttaches.has(key)) return
      const task = (async () => {
        try {
          const file = await service.fetchFile(asset)
          const liveScope = scope.sessions.scope(sessionId)
          if (liveScope === undefined) return
          const isVideoFocused = scope.conversation.toolFocus.storeFor(sessionId).getSnapshot() === VIDEO_GENERATION_TOOL_ID
          const isOrdinary = scope.sessions.binding(sessionId)?.session.getSnapshot().subagent === null
          let drafts
          if (isVideoFocused) drafts = scope.conversation.createDrafts(sessionId, [file])
          else drafts = scope.conversation.createDrafts(sessionId, [file], { upload: isOrdinary ? 'immediate' : 'inline' })
          const first = drafts[0]
          if (first === undefined) return
          if (!scope.conversation.input.for(liveScope).addAttachments([first.id])) {
            scope.conversation.releaseDraftAttachments(drafts)
            return
          }
          stagedDrafts.set(key, first.id)
        } catch (error: unknown) {
          // Leave composer untouched if the asset bytes fail to load.
          void error
        } finally {
          pendingAttaches.delete(key)
        }
      })()
      pendingAttaches.set(key, task)
    }

    scope.effect(() => scope.inputTriggers.registerSource(createLibraryMentionSource({
      toolFocus: sessionId => scope.conversation.toolFocus.storeFor(sessionId).getSnapshot(),
      assets: () => assetsState.observable.getSnapshot(),
      attachAsset,
      waitIfPendingAttach: async (sessionId, assetId) => {
        const pending = pendingAttaches.get(attachKey(sessionId, assetId))
        if (pending === undefined) return false
        await pending
        return true
      },
      frequentGroup: () => t('mediaLibrary.mention.frequentGroup'),
      recentGroup: () => t('mediaLibrary.mention.recentGroup'),
      attachHint: () => t('mediaLibrary.mention.attachHint'),
      videoHint: () => t('mediaLibrary.mention.videoHint'),
      loadingError: () => t('mediaLibrary.mention.loading'),
      missingError: () => t('mediaLibrary.mention.missing'),
    })), `ui-media-library: @mention source (${MEDIA_LIBRARY_MENTION_SOURCE})`)
  })
}
