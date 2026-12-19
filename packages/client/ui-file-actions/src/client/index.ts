/** Original-file actions independent of menu or image component ownership. */
import { IconCopyOutlineRegular, IconDownloadOutlineRegular, IconSaveOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { DesktopFileActions, FileActions } from '../types.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import {
  DeliverableDownloadAction,
  DirectoryArchiveAction,
  DocumentDownloadAction,
  DocumentEmptyDownloadAction,
  type BrowserFileControlsInjected,
} from './BrowserFileControls.tsx'
import { registerFileMenus } from './context-menus.tsx'
import { LocalOpenerBridge } from './local-opener.ts'
import { zh, en, ja, es, fr, de, ru, pt, type FileActionKey } from './locales.ts'
import { BrowserFileActions } from './files.ts'

export type { FileActions, FileActionSource, FileSaveResult } from '../types.ts'
export { LocalOpenerBridge, LOCAL_OPENER_ORIGIN, pathLeafName, workspaceArchiveUrl, workspaceDownloadUrl } from './local-opener.ts'
declare module '@deepseek-ai/cordis' {
  interface Context { /** Original-file saving and image clipboard commands. */ fileActions: FileActions }
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Original-file action labels and feedback. */
    fileActions: FileActionKey
  }
}
/** The native adapter is optional; Web uses its own download and save capabilities. */
export const inject = []
/** @param ctx - plugin-owned Client context. */
export function apply(ctx: Context): void {
  const desktop = (window as Window & { dshDesktop?: { fileActions?: DesktopFileActions } }).dshDesktop?.fileActions
  const actions = new BrowserFileActions(desktop)
  ctx.provide('fileActions', actions)
  ctx.effect(() => () => { actions.dispose() }, 'file actions: lifetime')
  ctx.inject(['contextMenus', 'slots', 'locale', 'remote', 'remote.workspaceFiles', 'remote.desktopFiles'], (child) => {
    const lifetime = new AbortController()
    child.effect(() => () => { lifetime.abort() }, 'file actions: controls lifetime')
    const hostDesktop = createSnapshotStore<boolean | null>(null)
    const opener = new LocalOpenerBridge()
    child.effect(() => {
      const onFocus = (): void => {
        if (hostDesktop.getSnapshot() === false) void opener.probe()
      }
      window.addEventListener('focus', onFocus)
      return () => { window.removeEventListener('focus', onFocus) }
    }, 'file actions: local opener focus probe')
    if (typeof child.remote.desktopFiles.canOpen === 'function') {
      void child.remote.desktopFiles.canOpen().then((result) => {
        if (!lifetime.signal.aborted) {
          const canOpen = result.ok && result.value
          hostDesktop.set(canOpen)
          if (!canOpen) void opener.probe()
        }
      }).catch((_error: unknown) => {
        // Leave availability unknown when the capability probe cannot be reached.
      })
    }
    child.effect(() => child.locale.register('fileActions', { zh, en, ja, es, fr, de, ru, pt }), 'file actions: locale')
    child.slots.inject('contextMenu.icon', function* () {
      for (const [key, Icon] of Object.entries({
        'file-actions.copy': IconCopyOutlineRegular, 'file-actions.download': IconDownloadOutlineRegular,
        'file-actions.save': IconSaveOutlineRegular,
      })) yield child.slots.register({ name: 'contextMenu.icon', key }, Icon)
    })
    registerFileMenus(child, actions, child.locale.bind('fileActions'), opener)
    const controlsInjected = (): BrowserFileControlsInjected => ({
      hooks: { hostDesktop, localOpener: opener.available },
      opener,
      notify: (message, ok) => { child.contextMenus.notify(message, ok) },
      lifetime: lifetime.signal,
    })
    child.slots.inject('sidebar.right.tab.document.actions', () => child.slots.register({
      name: 'sidebar.right.tab.document.actions',
      id: 'file-actions', locale: 'fileActions', inject: controlsInjected,
    }, DocumentDownloadAction))
    child.slots.inject('sidebar.right.tab.document.unpreviewable', () => child.slots.register({
      name: 'sidebar.right.tab.document.unpreviewable',
      id: 'file-actions', locale: 'fileActions', inject: controlsInjected,
    }, DocumentEmptyDownloadAction))
    child.slots.inject('deliverables.file.actions', () => child.slots.register({
      name: 'deliverables.file.actions',
      id: 'file-actions', locale: 'fileActions', inject: controlsInjected,
    }, DeliverableDownloadAction))
    child.slots.inject('deliverables.review.file.actions', () => child.slots.register({
      name: 'deliverables.review.file.actions',
      id: 'file-actions', locale: 'fileActions', inject: controlsInjected,
    }, DeliverableDownloadAction))
    child.slots.inject('sidebar.right.tab.files.actions', () => child.slots.register({
      name: 'sidebar.right.tab.files.actions',
      id: 'file-actions', locale: 'fileActions', inject: controlsInjected,
    }, DirectoryArchiveAction))
  })
}
