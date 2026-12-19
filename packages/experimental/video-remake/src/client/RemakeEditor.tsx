/** Inline editor for a tenant-owned request before its revision is claimed. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject, SubmitEvent } from 'react'
import { Button, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { RemakeMode } from '../record.ts'
import { remakeFileProblem, remakeRoles } from './draft.ts'
import type { MaterialProblem, RemakeRole } from './draft.ts'
import { loadRemakeEdit, remakeMaterialUrl, saveRemakeEdit } from './submit.ts'
import type { EditableMaterial, RemakeEditView } from './submit.ts'
import css from './remake.module.css'

/** Read abort state without leaving it narrowed across a later await. */
function readAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

const modes: readonly RemakeMode[] = ['product', 'person', 'both']
const materialLabels = { source: 'source', product: 'productImage', person: 'personImage' } as const
const materialAccept = { source: '.mp4,.mov,.webm', image: '.jpg,.jpeg,.png,.webp,.avif' } as const

type PickedMaterial = Extract<EditableMaterial, { file: File }> & { id: string }
type SelectedMaterial = EditableMaterial & { id: string }
type EditProblem = MaterialProblem | 'missingFiles' | 'editSaveFailed' | 'editUnavailable' | 'notesTooLong'

/** Edit the original submission, retaining local changes if the Gateway rejects the save.
 * @param props - latest owner view and the controls shared with the status card.
 * @returns the inline draft tied to the loaded work order.
 */
export function RemakeEditor({ view, started, readOnly, recordRevision, onView, onSaved, onCancel, t }: PropsLocale<'videoRemake'> & {
  readonly view: RemakeEditView
  readonly started: boolean
  readonly readOnly: boolean
  readonly recordRevision: number
  readonly onView: (view: RemakeEditView) => void
  readonly onSaved: (view: RemakeEditView) => void
  readonly onCancel: () => void
}) {
  const [base, setBase] = useState(view)
  const [modeChange, setModeChange] = useState<RemakeMode>()
  const [notesChange, setNotesChange] = useState<string>()
  const [picked, setPicked] = useState<readonly PickedMaterial[]>([])
  const [removed, setRemoved] = useState<readonly number[]>([])
  const [problem, setProblem] = useState<EditProblem>()
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [rebased, setRebased] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const editId = useRef<string | undefined>(undefined)
  const modeField = useRef<HTMLInputElement>(null)
  const mode = modeChange ?? base.mode
  const notes = notesChange ?? base.notes
  const roles = remakeRoles(mode)
  const locked = started || view.stage !== 'pending'
  const unavailableNow = unavailable || readOnly || !view.editable || view.revision == null
  const stale = !locked && !unavailableNow && (view.revision !== base.revision || recordRevision > (base.revision ?? 0))
  const blocked = locked || unavailableNow || stale
  const selected: readonly SelectedMaterial[] = [
    ...base.files.flatMap((file, previousIndex) => {
      if (!roles.includes(file.role) || removed.includes(previousIndex)
        || (file.role === 'source' && picked.some(item => item.role === 'source'))) return []
      return [{ ...file, previousIndex, id: `stored-${previousIndex}` }]
    }),
    ...picked.filter(item => roles.includes(item.role)),
  ]

  useEffect(() => () => { request.current?.abort() }, [])
  useEffect(() => { modeField.current?.focus({ preventScroll: true }) }, [base.revision])

  const changeDraft = useCallback((): void => {
    editId.current = undefined
    setProblem(undefined)
  }, [])

  const add = (role: RemakeRole, files: readonly File[]): void => {
    const retained = role === 'source' ? selected.filter(item => item.role !== role).length : selected.length
    const invalid = remakeFileProblem(role, files, retained)
    if (invalid !== undefined) {
      setProblem(invalid)
      return
    }
    const additions = files.map(file => ({ id: randomUUID(), role, file }))
    setPicked(current => [...(role === 'source' ? current.filter(item => item.role !== role) : current), ...additions])
    if (role === 'source') {
      setRemoved(current => [...new Set([...current, ...base.files.flatMap((item, index) => item.role === role ? [index] : [])])])
    }
    changeDraft()
  }

  const remove = (item: SelectedMaterial): void => {
    if (item.previousIndex !== undefined) {
      const index = item.previousIndex
      setRemoved(current => [...current, index])
    } else {
      setPicked(current => current.filter(candidate => candidate.id !== item.id))
    }
    changeDraft()
  }

  const rebase = useCallback((): void => {
    setBase(view)
    setRemoved([])
    setRebased(true)
    changeDraft()
  }, [changeDraft, view])

  const save = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (request.current !== undefined || blocked || base.revision == null) return
    if (roles.some(role => !selected.some(item => item.role === role))) {
      setProblem('missingFiles')
      return
    }
    if (selected.length > 16) {
      setProblem('tooManyFiles')
      return
    }
    const trimmed = notes.trim()
    if (trimmed.length > 4000) {
      setProblem('notesTooLong')
      return
    }
    const controller = new AbortController()
    request.current = controller
    const signal = controller.signal
    const id = editId.current ??= randomUUID()
    const materials = roles.flatMap(role => selected.filter(item => item.role === role))
    setBusy(true)
    setProblem(undefined)
    try {
      const outcome = await saveRemakeEdit({
        jobId: base.jobId, revision: base.revision, editId: id, mode, notes: trimmed, materials,
      }, signal)
      if (signal.aborted) return
      if (outcome.kind === 'saved') {
        onSaved(outcome.view)
        return
      }
      if (outcome.kind === 'conflict') {
        const current = await loadRemakeEdit(base.jobId, signal)
        if (readAborted(signal)) return
        if (current === undefined) setUnavailable(true)
        else {
          onView(current)
          if (current.editable && current.revision === base.revision) setProblem('editSaveFailed')
        }
        return
      }
      if (outcome.kind === 'unavailable') setUnavailable(true)
      else {
        editId.current = undefined
        setProblem('editSaveFailed')
      }
    } catch {
      if (!signal.aborted) setProblem('editSaveFailed')
    } finally {
      request.current = undefined
      if (!signal.aborted) setBusy(false)
    }
  }

  let feedback: EditProblem | 'editLocked' | 'editConflict' | undefined
  if (locked) feedback = 'editLocked'
  else if (unavailableNow) feedback = 'editUnavailable'
  else if (stale) feedback = 'editConflict'
  else feedback = problem
  const saveLabel = busy ? 'editSaving' : 'editSave'
  return <form className={css.editForm} aria-label={t('editOrder')} aria-busy={busy}
    onSubmit={(event) => { void save(event) }}>
    <fieldset className={css.editFields} disabled={busy}>
      <div className={css.modeRow} role="radiogroup" aria-label={t('editMode')}>
        <span>{t('editMode')}</span>
        <div className={css.modeChoices}>
          {modes.map(option => <label key={option}>
            <input type="radio" ref={mode === option ? modeField : undefined} name="remake-mode"
              checked={mode === option} disabled={blocked} onChange={() => {
                setModeChange(option === base.mode ? undefined : option)
                changeDraft()
              }} />
            <span>{t(option)}</span>
          </label>)}
        </div>
      </div>
      <div className={css.orderGrid}>
        {roles.map(role => <EditMaterial key={role} {...{ role, t, add, remove }} view={base}
          materials={selected.filter(item => item.role === role)} disabled={blocked} />)}
      </div>
      <label className={css.editField}>
        <span>{t('notes')}</span>
        <textarea className={css.editInput} rows={3} maxLength={4000} value={notes} readOnly={blocked} onChange={(event) => {
          const value = event.currentTarget.value
          setNotesChange(value === base.notes ? undefined : value)
          changeDraft()
        }} />
      </label>
    </fieldset>
    {feedback !== undefined && <p className={css.editProblem} role="alert">{t(feedback)}</p>}
    {rebased && feedback === undefined && <p role="status">{t('editReviewMaterials')}</p>}
    <div className={css.editActions}>
      <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
        {t(locked || unavailableNow ? 'dismissEdit' : 'cancelDrop')}
      </Button>
      {stale ? <Button variant="outline" size="sm" onClick={rebase}
        disabled={busy || (view.revision ?? 0) < recordRevision}>{t('editLoadLatest')}</Button>
        : <Button type="submit" variant="primary" size="sm" disabled={busy || blocked}>
          {t(saveLabel)}
        </Button>}
    </div>
  </form>
}

/** Show the submitted files in the same role order as the editor, preserving their original file indices.
 * @param props - The tenant's current order revision and localized labels.
 * @returns A comparison of the source clip and its replacement references.
 */
export function OrderMaterials({ view, t }: PropsLocale<'videoRemake'> & { view: RemakeEditView }) {
  const materials = view.files.map((file, previousIndex) => ({ ...file, previousIndex, id: `stored-${previousIndex}` }))
  return <div className={css.orderGrid} role="group" aria-label={t('materials')}>
    {remakeRoles(view.mode).map((role) => {
      const items = materials.filter(item => item.role === role)
      return items.length > 0 && <EditMaterial key={role} {...{ role, t, view }} materials={items} disabled />
    })}
  </div>
}

function MaterialPreview({
  item, url, label, fallback,
}: { item: SelectedMaterial; url: string | undefined; label: string; fallback: string }) {
  const [local, setLocal] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (item.file === undefined) return
    const src = URL.createObjectURL(item.file)
    setLocal(src)
    return () => { URL.revokeObjectURL(src) }
  }, [item.file])
  const src = url ?? local
  if (src === undefined) return null
  if (failed) return <span className={css.mediaFallback}>{fallback}</span>
  return item.role === 'source'
    ? <video className={css.orderPreview} controls playsInline preload="metadata" src={src}
      aria-label={label} onError={() => { setFailed(true) }} />
    : <a href={src} target="_blank" rel="noreferrer" className={css.orderImage}>
      <img className={css.orderPreview} src={src} alt={label} loading="lazy" onError={() => { setFailed(true) }} />
    </a>
}

function EditMaterial({ role, t, add, remove, view, materials, disabled }: PropsLocale<'videoRemake'> & {
  role: RemakeRole
  view: RemakeEditView
  materials: readonly SelectedMaterial[]
  disabled: boolean
  add?: (role: RemakeRole, files: readonly File[]) => void
  remove?: (material: SelectedMaterial) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const label = t(materialLabels[role])
  const chooseFile = useCallback((): void => { input.current?.click() }, [])
  return <div className={css.orderTile} role="group" aria-label={label}>
    <div className={css.editMaterialHeader}>
      <span>{label}</span>
      {add !== undefined && <><input ref={input} type="file" hidden disabled={disabled} multiple={role !== 'source'}
        accept={role === 'source' ? materialAccept.source : materialAccept.image} onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (files.length > 0) add(role, files)
        }} />
      <Button ref={pick} size="sm" variant="outline" disabled={disabled} onClick={chooseFile}
        aria-label={t(role === 'source' && materials.length > 0 ? 'editReplaceRole' : 'editAddRole', { label })}>
        {t(role === 'source' && materials.length > 0 ? 'editReplace' : 'add')}
      </Button></>}
    </div>
    {materials.length > 0 && <ul className={css.editFileList}>
      {materials.map((material, position) => <EditMaterialRow key={material.id}
        material={material} position={position} view={view} pick={pick} remove={remove} disabled={disabled} t={t} />)}
    </ul>}
  </div>
}

function EditMaterialRow({ material, position, view, pick, remove, disabled, t }: PropsLocale<'videoRemake'> & {
  material: SelectedMaterial
  position: number
  view: RemakeEditView
  pick: RefObject<HTMLButtonElement | null>
  remove?: ((material: SelectedMaterial) => void) | undefined
  disabled: boolean
}) {
  const removeMaterial = useCallback((): void => {
    if (remove === undefined) return
    remove(material)
    pick.current?.focus({ preventScroll: true })
  }, [material, pick, remove])
  const name = material.file === undefined ? material.name : material.file.name
  const url = view.revision != null && material.previousIndex !== undefined
    ? remakeMaterialUrl(view.jobId, view.revision, material.previousIndex) : undefined
  return <li>
    {position === 0 && <MaterialPreview key={url ?? material.id} item={material} url={url}
      label={name} fallback={t('materialPreviewFailed')} />}
    <div className={css.fileRow}>
      {url === undefined ? <span>{name}</span> : <a href={url} target="_blank" rel="noreferrer">{name}</a>}
      {remove !== undefined && <Button size="sm" disabled={disabled} aria-label={t('remove', { label: name })}
        onClick={removeMaterial} icon={<IconCloseOutlineRegular size={14} aria-hidden />} />}
    </div>
  </li>
}
