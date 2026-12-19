/**
 * Upload box shown above the upload folder's product codes on Hosts without
 * the shared source drive. The operator names the product code and picks its
 * originals (files, or the whole product folder); the batch replaces that
 * code's `原图/` as one unit.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/ProductUploadForm
 */

import { useCallback, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProductPipelineUploadCapability } from '@deepseek-ai/dsh-product-pipeline/types'
import { folderCode, pickOriginals } from './upload.ts'
import css from './ProductUploadForm.module.css'

/** Upload box props. */
export interface ProductUploadFormProps {
  capability: ProductPipelineUploadCapability
  /** Post and commit one batch; resolves the product path to select. */
  onUpload: (code: string, files: readonly File[], onProgress: (done: number, total: number) => void) => Promise<string>
  /** Refresh the list and select the uploaded product. */
  onUploaded: (relativePath: string) => void
  /** Reports whether a batch is in flight, so the panel can hold its dismissal. */
  onBusyChange: (busy: boolean) => void
  disabled: boolean
  t: TranslateNS<'productPipeline'>
}

type Status =
  | { readonly kind: 'idle' }
  | { readonly kind: 'uploading'; readonly done: number; readonly total: number }
  | { readonly kind: 'done'; readonly count: number }
  | { readonly kind: 'error'; readonly message: string }

/**
 * Render the upload box.
 * @param props - see {@link ProductUploadFormProps}.
 * @returns the form surface.
 */
export function ProductUploadForm({ capability, onUpload, onUploaded, onBusyChange, disabled, t }: ProductUploadFormProps) {
  const [code, setCode] = useState('')
  const [files, setFiles] = useState<readonly File[]>([])
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const filesInput = useRef<HTMLInputElement | null>(null)
  const folderInput = useRef<HTMLInputElement | null>(null)
  const uploading = status.kind === 'uploading'

  const choose = (list: FileList | null): void => {
    const all = list === null ? [] : [...list]
    const implied = folderCode(all)
    if (implied !== null && code.trim() === '') setCode(implied)
    setFiles(pickOriginals(all))
    setStatus({ kind: 'idle' })
  }

  const blocker = ((): string | null => {
    if (code.trim() === '') return t('upload.missing.code')
    if (files.length === 0) return t('upload.missing.files')
    if (files.length > capability.maxFiles) return t('upload.tooMany', { max: capability.maxFiles })
    const large = files.find(file => file.size > capability.maxFileBytes)
    if (large !== undefined) {
      return t('upload.tooLarge', { name: large.name, mb: Math.floor(capability.maxFileBytes / (1024 * 1024)) })
    }
    return null
  })()

  const submit = useCallback((): void => {
    if (blocker !== null || uploading) return
    const count = files.length
    setStatus({ kind: 'uploading', done: 0, total: count })
    onBusyChange(true)
    void onUpload(code.trim(), files, (done, total) => { setStatus({ kind: 'uploading', done, total }) })
      .then((relativePath) => {
        setStatus({ kind: 'done', count })
        setFiles([])
        setCode('')
        if (filesInput.current !== null) filesInput.current.value = ''
        if (folderInput.current !== null) folderInput.current.value = ''
        onUploaded(relativePath)
      }, (reason: unknown) => {
        setStatus({ kind: 'error', message: reason instanceof Error ? reason.message : String(reason) })
      })
      .finally(() => { onBusyChange(false) })
  }, [blocker, code, files, onBusyChange, onUpload, onUploaded, uploading])
  const openFiles = useCallback((): void => { filesInput.current?.click() }, [])
  const openFolder = useCallback((): void => { folderInput.current?.click() }, [])

  let message: string | null
  if (status.kind === 'uploading') message = t('upload.progress', { done: status.done, total: status.total })
  else if (status.kind === 'done') message = t('upload.done', { count: status.count })
  else if (status.kind === 'error') message = t('upload.failed', { reason: status.message })
  else if (files.length > 0 && blocker !== null) message = blocker
  else message = null

  return (
    <div className={css.form} role="group" aria-label={t('upload.title')}>
      <span className={css.title}>{t('upload.title')}</span>
      <p className={css.hint}>{t('upload.hint', { max: capability.maxFiles })}</p>
      <div className={css.row}>
        <input
          className={css.code}
          type="text"
          value={code}
          placeholder={t('upload.code.placeholder')}
          aria-label={t('upload.code')}
          autoComplete="off"
          disabled={disabled || uploading}
          onChange={(event) => { setCode(event.target.value) }}
        />
        <input ref={filesInput} className={css.hidden} type="file" multiple accept=".jpg,.jpeg,.png,image/jpeg,image/png"
          aria-label={t('upload.files')} onChange={(event) => { choose(event.target.files) }} />
        {/* `webkitdirectory` is not in React's typings; spread keeps it a plain attribute. */}
        <input ref={folderInput} className={css.hidden} type="file" multiple {...{ webkitdirectory: '' }}
          aria-label={t('upload.folder')} onChange={(event) => { choose(event.target.files) }} />
        <Button size="sm" variant="outline" disabled={disabled || uploading}
          onClick={openFiles}>{t('upload.files')}</Button>
        <Button size="sm" variant="outline" disabled={disabled || uploading}
          onClick={openFolder}>{t('upload.folder')}</Button>
      </div>
      <div className={css.row}>
        {files.length > 0 && <span className={css.count}>{t('upload.selected', { count: files.length })}</span>}
        <Button size="sm" variant="primary" disabled={disabled || uploading || blocker !== null} onClick={submit}>
          {t('upload.submit')}
        </Button>
      </div>
      {message !== null && (
        <p className={css.message} role={status.kind === 'error' ? 'alert' : 'status'}
          data-tone={status.kind === 'error' || (status.kind === 'idle' && blocker !== null) ? 'error' : undefined}>
          {message}
        </p>
      )}
    </div>
  )
}
