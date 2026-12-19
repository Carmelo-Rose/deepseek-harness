/**
 * Browser-first download, directory ZIP, and optional local-opener controls
 * rendered when the Host has no local desktop (`desktopFiles.canOpen() === false`).
 */

import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  IconDownloadOutlineRegular,
  IconFolderOpenOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-deliverables/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import {
  pathLeafName,
  triggerStreamingDownload,
  workspaceArchiveUrl,
  workspaceDownloadUrl,
  type LocalOpenerBridge,
} from './local-opener.ts'
import type { FileActionKey } from './locales.ts'
import css from './BrowserFileControls.module.css'

/** Shared state and actions injected into browser file/directory controls. */
export interface BrowserFileControlsInjected {
  hooks: {
    hostDesktop: ObservableSnapshot<boolean | null>
    localOpener: ObservableSnapshot<boolean>
  }
  opener: LocalOpenerBridge
  notify: (message: string, ok: boolean) => void
  lifetime: AbortSignal
}

type SharedProps = InjectFace<BrowserFileControlsInjected> & PropsLocale<'fileActions'>

function useOpenLocal(
  opener: LocalOpenerBridge,
  notify: BrowserFileControlsInjected['notify'],
  lifetime: AbortSignal,
  t: (key: FileActionKey) => string,
) {
  const [busy, setBusy] = useState(false)
  const openFile = useCallback(async (sessionId: string, filePath: string, action: 'open' | 'reveal' = 'open') => {
    if (busy) return
    setBusy(true)
    const url = workspaceDownloadUrl(document.baseURI, sessionId, filePath)
    const name = pathLeafName(filePath, 'file')
    try {
      await opener.openFile(url, name, sessionId, action, lifetime)
    } catch (_error) {
      // Fall back clearly without silently opening anything on the server.
      notify(t('action.openLocalFailed'), false)
    } finally {
      setBusy(false)
    }
  }, [busy, lifetime, notify, opener, t])
  const openDirectory = useCallback(async (sessionId: string, dirPath: string) => {
    if (busy) return
    setBusy(true)
    const url = workspaceArchiveUrl(document.baseURI, sessionId, dirPath)
    const name = pathLeafName(dirPath, 'workspace')
    try {
      await opener.openDirectory(url, name, sessionId, lifetime)
    } catch (_error) {
      notify(t('action.openLocalFailed'), false)
    } finally {
      setBusy(false)
    }
  }, [busy, lifetime, notify, opener, t])
  return { busy, openFile, openDirectory }
}

/**
 * Compact header controls for document previews when Host desktop is disabled.
 * @param props - document path, Session id, desktop/opener snapshots, and labels.
 * @returns local-open + download controls, or null while Host desktop is active.
 */
export function DocumentDownloadAction(
  props: PropsRuntime<'sidebar.right.tab.document.actions'> & SharedProps,
): ReactNode {
  const desktop = props.useHostDesktop(value => value)
  const hasOpener = props.useLocalOpener(value => value)
  const { busy, openFile } = useOpenLocal(props.opener, props.notify, props.lifetime, props.t)
  useEffect(() => {
    if (desktop === false) void props.opener.probe()
  }, [desktop, props.opener])
  const download = useCallback(() => {
    triggerStreamingDownload(workspaceDownloadUrl(document.baseURI, props.sessionId, props.absolutePath))
  }, [props.absolutePath, props.sessionId])
  if (desktop !== false) return null
  return (
    <span className={css.group}>
      {hasOpener && (
        <Tooltip label={props.t('action.openLocal')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.button}
            disabled={busy}
            aria-label={props.t('action.openLocal')}
            data-file-action="open-local"
            onClick={() => { void openFile(props.sessionId, props.absolutePath, 'open') }}
          >
            <IconFolderOpenOutlineRegular size={14} />
          </button>
        </Tooltip>
      )}
      <Tooltip label={props.t('action.downloadFile')} side="bottom" delayMs={500}>
        <button
          type="button"
          className={css.button}
          aria-label={props.t('action.downloadFile')}
          data-file-action="download"
          onClick={download}
        >
          <IconDownloadOutlineRegular size={14} />
        </button>
      </Tooltip>
    </span>
  )
}

/**
 * Prominent controls shown for unpreviewable files when Host desktop is disabled.
 * @param props - document path, Session id, desktop/opener snapshots, and labels.
 * @returns labeled download (and optional local-open) buttons, or null while Host desktop is active.
 */
export function DocumentEmptyDownloadAction(
  props: PropsRuntime<'sidebar.right.tab.document.unpreviewable'> & SharedProps,
): ReactNode {
  const desktop = props.useHostDesktop(value => value)
  const hasOpener = props.useLocalOpener(value => value)
  const { busy, openFile } = useOpenLocal(props.opener, props.notify, props.lifetime, props.t)
  useEffect(() => {
    if (desktop === false) void props.opener.probe()
  }, [desktop, props.opener])
  const download = useCallback(() => {
    triggerStreamingDownload(workspaceDownloadUrl(document.baseURI, props.sessionId, props.absolutePath))
  }, [props.absolutePath, props.sessionId])
  if (desktop !== false) return null
  return (
    <span className={css.groupLarge}>
      {hasOpener && (
        <button
          type="button"
          className={`${css.button} ${css.large}`}
          disabled={busy}
          data-file-action="open-local"
          onClick={() => { void openFile(props.sessionId, props.absolutePath, 'open') }}
        >
          <IconFolderOpenOutlineRegular size={16} />
          <span>{busy ? props.t('action.openingLocal') : props.t('action.openLocal')}</span>
        </button>
      )}
      <button
        type="button"
        className={`${css.button} ${css.large}`}
        data-file-action="download"
        onClick={download}
      >
        <IconDownloadOutlineRegular size={16} />
        <span>{props.t('action.downloadFile')}</span>
      </button>
    </span>
  )
}

/**
 * Compact actions for delivery cards and review tabs when Host desktop is unavailable.
 * @param props - delivery owner props carrying optional `downloadPath` and Session id.
 * @returns download (and optional local-open) controls, or null when Host desktop handles it.
 */
export function DeliverableDownloadAction(
  props: Pick<PropsRuntime<'deliverables.file.actions'>, 'available' | 'downloadPath' | 'sessionId'> & SharedProps,
): ReactNode {
  const hasOpener = props.useLocalOpener(value => value)
  const { busy, openFile } = useOpenLocal(props.opener, props.notify, props.lifetime, props.t)
  const downloadPath = props.downloadPath
  useEffect(() => {
    if (!props.available && downloadPath !== undefined) void props.opener.probe()
  }, [downloadPath, props.available, props.opener])
  const download = useCallback(() => {
    if (downloadPath === undefined) return
    triggerStreamingDownload(workspaceDownloadUrl(document.baseURI, props.sessionId, downloadPath))
  }, [downloadPath, props.sessionId])
  if (props.available || downloadPath === undefined) return null
  return (
    <span className={css.group}>
      {hasOpener && (
        <Tooltip label={props.t('action.openLocal')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.button}
            disabled={busy}
            aria-label={props.t('action.openLocal')}
            data-file-action="open-local"
            onClick={() => { void openFile(props.sessionId, downloadPath, 'open') }}
          >
            <IconFolderOpenOutlineRegular size={14} />
          </button>
        </Tooltip>
      )}
      <Tooltip label={props.t('action.downloadFile')} side="bottom" delayMs={500}>
        <button
          type="button"
          className={css.button}
          aria-label={props.t('action.downloadFile')}
          data-file-action="download"
          onClick={download}
        >
          <IconDownloadOutlineRegular size={14} />
        </button>
      </Tooltip>
    </span>
  )
}

/**
 * Compact header controls for the right-sidebar files page when Host desktop is disabled.
 * @param props - workspace root path, Session id, desktop/opener snapshots, and labels.
 * @returns local folder-open + ZIP archive controls, or null while Host desktop is active.
 */
export function DirectoryArchiveAction(
  props: PropsRuntime<'sidebar.right.tab.files.actions'> & SharedProps,
): ReactNode {
  const desktop = props.useHostDesktop(value => value)
  const hasOpener = props.useLocalOpener(value => value)
  const { busy, openDirectory } = useOpenLocal(props.opener, props.notify, props.lifetime, props.t)
  useEffect(() => {
    if (desktop === false) void props.opener.probe()
  }, [desktop, props.opener])
  const downloadZip = useCallback(() => {
    triggerStreamingDownload(workspaceArchiveUrl(document.baseURI, props.sessionId, props.absolutePath))
  }, [props.absolutePath, props.sessionId])
  if (desktop !== false) return null
  return (
    <span className={css.group}>
      {hasOpener && (
        <Tooltip label={props.t('action.openFolderLocal')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.button}
            disabled={busy}
            aria-label={props.t('action.openFolderLocal')}
            data-file-action="open-folder-local"
            onClick={() => { void openDirectory(props.sessionId, props.absolutePath) }}
          >
            <IconFolderOpenOutlineRegular size={14} />
          </button>
        </Tooltip>
      )}
      <Tooltip label={props.t('action.downloadZip')} side="bottom" delayMs={500}>
        <button
          type="button"
          className={css.button}
          aria-label={props.t('action.downloadZip')}
          data-file-action="download-zip"
          onClick={downloadZip}
        >
          <IconDownloadOutlineRegular size={14} />
        </button>
      </Tooltip>
    </span>
  )
}
