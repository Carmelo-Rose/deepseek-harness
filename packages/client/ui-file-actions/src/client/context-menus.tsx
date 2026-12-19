/** Original-file menu contributions owned by the file-action capability. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileActions, FileActionSource } from '../types.ts'
import { fileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import mime from 'mime'
import type { FileActionKey } from './locales.ts'
import {
  pathLeafName,
  triggerStreamingDownload,
  workspaceArchiveUrl,
  workspaceDownloadUrl,
  type LocalOpenerBridge,
} from './local-opener.ts'

class TooLargeForMemoryDownload extends Error {
  constructor(readonly sessionId: SessionId, readonly path: string) {
    super('File exceeds in-memory read limit')
  }
}

/**
 * Register original-byte operations without requiring an application-opening plugin.
 * @param ctx - menu and authorized file-read services.
 * @param actions - file-action owner.
 * @param t - localized labels and feedback.
 * @param opener - optional local-opener bridge for directory ZIP and local-device open actions.
 */
export function registerFileMenus(
  ctx: Context,
  actions: FileActions,
  t: (key: FileActionKey) => string,
  opener?: LocalOpenerBridge,
): void {
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort() }, 'file actions: feedback lifetime')
  const read = (sessionId: SessionId, path: string, mediaType: string, error: string) => async (signal: AbortSignal): Promise<Blob> => {
    const result = await ctx.remote.workspaceFiles.readBytes(sessionId, path, {}, signal)
    if (!result.ok) {
      if (result.error.code === 'workspace-file/too-large') {
        throw new TooLargeForMemoryDownload(sessionId, path)
      }
      throw new Error(error)
    }
    return new Blob([new Uint8Array(result.value.data)], { type: mediaType })
  }
  const save = async (source: FileActionSource, mode: 'download' | 'saveAs'): Promise<void> => {
    let result
    try {
      result = await actions.save(source, mode)
    } catch (error: unknown) {
      if (mode === 'download' && error instanceof TooLargeForMemoryDownload) {
        triggerStreamingDownload(workspaceDownloadUrl(document.baseURI, error.sessionId, error.path))
        ctx.contextMenus.notify(t('menu.downloadStarted'), true, undefined)
        return
      }
      throw error
    }
    lifetime.signal.throwIfAborted()
    if (result.status === 'cancelled') return
    ctx.contextMenus.notify(
      t(result.status === 'requested' ? 'menu.downloadStarted' : mode === 'download' ? 'menu.downloaded' : 'menu.saved'),
      true,
      result.status !== 'saved' ? undefined : {
        label: t(document.documentElement.dataset.platform === 'darwin' ? 'menu.finder' : 'menu.reveal'),
        failureLabel: t('path.revealError'),
        run: async () => {
          lifetime.signal.throwIfAborted()
          const opened = await ctx.remote.desktopFiles.open({ path: result.path, action: 'reveal' }, lifetime.signal)
          if (!opened.ok) throw new Error('File location unavailable')
        },
      },
    )
  }
  const copy = async (source: FileActionSource): Promise<void> => {
    await actions.copyImage(source)
    ctx.contextMenus.notify(t('menu.copied'), true)
  }
  ctx.effect(() => ctx.contextMenus.register({
    id: 'file-actions.file', target: 'file', order: 200,
    resolve: async ({ sessionId, path }, signal) => {
      let absolutePath: string | undefined
      try {
        const result = await ctx.remote.workspaceFiles.stat(sessionId, path, signal)
        absolutePath = result.ok ? result.value.absolutePath : undefined
      } catch (_error) {
        // Failed metadata disables operations that require the source file.
        signal.throwIfAborted()
      }
      signal.throwIfAborted()
      const available = absolutePath !== undefined
      const mediaType = mime.getType(path) ?? ''
      const source: FileActionSource = {
        url: fileMediaUrl(document.baseURI, absolutePath ?? path) ?? path,
        name: path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1),
        mediaType,
        read: read(sessionId, path, mediaType, 'Original file unavailable'),
      }
      return [
        ...mediaType.startsWith('image/') ? [
          { id: 'copyImage', icon: { key: 'file-actions.copy' }, separatorBefore: true, failureLabel: t('menu.copyFailed'),
            label: t('menu.copyImage'), disabled: !available, run: () => copy(source) },
        ] : [],
        ...mediaType.startsWith('image/') || !actions.canSaveAs ? [
          { id: 'download', icon: { key: 'file-actions.download' }, failureLabel: t('menu.saveFailed'),
            label: t('menu.download'), disabled: !available, run: () => save(source, 'download') },
        ] : [],
        ...actions.canSaveAs ? [
          { id: 'saveAs', icon: { key: 'file-actions.save' }, failureLabel: t('menu.saveFailed'), label: t('menu.saveAs'),
            disabled: !available, run: () => save(source, 'saveAs') },
        ] : [],
      ]
    },
  }), 'file actions: file menu')
  ctx.effect(() => ctx.contextMenus.register({
    id: 'file-actions.image', target: 'image', order: 100,
    resolve: (target) => {
      const { sessionId, path } = target
      const name = target.name ?? path?.split(/[\\/]/u).pop()
      const mediaType = target.mediaType || mime.getType(name ?? target.url) || undefined
      const source: FileActionSource = {
        ...target,
        ...(name === undefined ? {} : { name }),
        ...(mediaType === undefined ? {} : { mediaType }),
        ...(path === undefined || sessionId === undefined ? {} : {
          read: read(sessionId, path, mediaType ?? '', 'Original image unavailable'),
        }),
      }
      return [
        { id: 'copy', icon: { key: 'file-actions.copy' }, failureLabel: t('menu.copyFailed'), label: t('menu.copyImage'), run: () => copy(source) },
        { id: 'download', icon: { key: 'file-actions.download' }, failureLabel: t('menu.saveFailed'), label: t('menu.download'), run: () => save(source, 'download') },
        ...actions.canSaveAs ? [
          { id: 'saveAs', icon: { key: 'file-actions.save' }, failureLabel: t('menu.saveFailed'), label: t('menu.saveAs'),
            run: () => save(source, 'saveAs') },
        ] : [],
      ]
    },
  }), 'file actions: image menu')
  if (opener !== undefined) {
    ctx.effect(() => ctx.contextMenus.register({
      id: 'file-actions.directory', target: 'directory', order: 200,
      observe: () => [opener.available],
      resolve: async ({ sessionId, path }) => {
        const hasOpener = await opener.probe()
        const archiveUrl = workspaceArchiveUrl(document.baseURI, sessionId, path)
        const dirName = pathLeafName(path, 'workspace')
        return [
          ...hasOpener ? [{
            id: 'openLocal',
            icon: { key: 'file-actions.download' },
            label: t('action.openFolderLocal'),
            failureLabel: t('action.openLocalFailed'),
            run: async () => {
              await opener.openDirectory(archiveUrl, dirName, sessionId, lifetime.signal)
            },
          }] : [],
          {
            id: 'downloadZip',
            icon: { key: 'file-actions.download' },
            label: t('action.downloadZip'),
            failureLabel: t('action.zipFailed'),
            run: () => {
              triggerStreamingDownload(archiveUrl)
              ctx.contextMenus.notify(t('menu.downloadStarted'), true, undefined)
            },
          },
        ]
      },
    }), 'file actions: directory menu')
  }
}
