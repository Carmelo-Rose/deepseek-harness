/** Local folder intake with native selection gestures inside the browser's granted directory. */

import { useEffect, useRef, useState } from 'react'
import { Button, IconFolderOpenOutlineRegular, Modal, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { complianceFolderFromFiles, pickComplianceFolder, type ComplianceFolderSource } from './folder-picker.ts'
import css from './compliance.module.css'

interface FolderPickerProps extends PropsLocale<'productCompliance'> {
  readonly folderCount: number
  readonly onFiles: (files: readonly File[]) => void
  readonly onProblem: (problem: string) => void
}

/**
 * Pick a local folder, or use its child folders as separate products.
 * @param props - folder attachment count, localization, and intake callbacks.
 * @returns the composer segment, file input fallback, and child folder dialog.
 */
export function FolderPicker({ folderCount, onFiles, onProblem, t }: FolderPickerProps) {
  const input = useRef<HTMLInputElement | null>(null)
  const request = useRef<AbortController | null>(null)
  const [folder, setFolder] = useState<ComplianceFolderSource | null>(null)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => () => { request.current?.abort() }, [])

  const run = async (load: (signal: AbortSignal) => Promise<void>, failed: (error: unknown) => void): Promise<void> => {
    if (request.current !== null) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try { await load(controller.signal) }
    catch (error: unknown) { if (!controller.signal.aborted) failed(error) }
    finally {
      if (request.current === controller) {
        request.current = null
        if (!controller.signal.aborted) setBusy(false)
      }
    }
  }
  const review = (source: ComplianceFolderSource): void => {
    setSelected([])
    setProblem(null)
    setFolder(source)
  }
  const close = (): void => {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setFolder(null)
  }
  const pick = (): void => {
    void run(async (signal) => {
      const source = pickComplianceFolder(signal)
      if (source === undefined) {
        input.current?.click()
        return
      }
      const granted = await source
      signal.throwIfAborted()
      if (granted.children.length > 1) review(granted)
      else {
        const { files } = await granted.read(null, signal)
        signal.throwIfAborted()
        if (files.length === 0) onProblem(t('noFolderImages'))
        else onFiles(files)
      }
    }, (error) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) onProblem(t('fileReadFailed'))
    })
  }
  const confirm = (names: readonly string[] | null): void => {
    if (folder === null) return
    setProblem(null)
    void run(async (signal) => {
      const { files, emptyChild } = await folder.read(names, signal)
      signal.throwIfAborted()
      if (emptyChild !== undefined) {
        setProblem(t('folder.emptyChild', { name: emptyChild }))
        return
      }
      if (files.length === 0) {
        setProblem(t('noFolderImages'))
        return
      }
      setFolder(null)
      onFiles(files)
    }, () => { setProblem(t('fileReadFailed')) })
  }

  return <>
    <ModeChip.Segment kind="param" label={t('selectFolder')} icon={<IconFolderOpenOutlineRegular size={14} />} onClick={pick}>
      {folderCount === 0 ? t('composer.folder') : t('composer.folderCount', { count: folderCount })}
    </ModeChip.Segment>
    <input ref={input} type="file" hidden {...{ webkitdirectory: '' }} aria-label={t('selectFolder')} onChange={(event) => {
      const files = Array.from(event.currentTarget.files ?? [])
      event.currentTarget.value = ''
      const source = complianceFolderFromFiles(files)
      if (source !== null && source.children.length > 1) review(source)
      else onFiles(files)
    }} />
    {folder !== null && <Modal open title={t('folder.pickerTitle')}
      description={t('folder.pickerHint', { name: folder.name })} closeLabel={t('close')} onClose={close}
      className={css.folderPicker} contentClassName={css.modalContent}
      footer={<div className={css.actions}>
        <Button disabled={busy} onClick={() => { confirm(null) }}>{t('folder.addWhole')}</Button>
        <Button variant="primary" disabled={busy || selected.length === 0} onClick={() => { confirm(selected) }}>
          {busy ? t('loading') : t('folder.addSelected')}
        </Button>
      </div>}>
      <select className={css.folderOptions} aria-label={t('folder.children')} multiple
        size={Math.min(8, folder.children.length)} disabled={busy} data-modal-autofocus
        value={selected} onChange={(event) => { setSelected(Array.from(event.currentTarget.selectedOptions, option => option.value)) }}>
        {folder.children.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      {problem !== null && <p className={css.notice} role="alert">{problem}</p>}
    </Modal>}
  </>
}
