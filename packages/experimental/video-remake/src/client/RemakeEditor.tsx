/** Inline editor for a tenant-owned request before its revision is claimed. */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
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
  const request = useRef<AbortController>()
  const editId = useRef<string>()
  const modeField = useRef<HTMLSelectElement>(null)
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

  const changeDraft = (): void => {
    editId.current = undefined
    setProblem(undefined)
  }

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

  const rebase = (): void => {
    setBase(view)
    setRemoved([])
    setRebased(true)
    changeDraft()
  }

  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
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

  const feedback = locked ? 'editLocked' : unavailableNow ? 'editUnavailable' : stale ? 'editConflict' : problem
  return <form className={css.editForm} aria-label={t('editOrder')} aria-busy={busy}
    onSubmit={(event) => { void save(event) }}>
    <fieldset className={css.editFields} disabled={busy}>
      <label className={css.editField}>
        <span>{t('editMode')}</span>
        <select ref={modeField} value={mode} className={css.editInput} disabled={blocked} onChange={(event) => {
          const next = modes.find(candidate => candidate === event.currentTarget.value)
          if (next !== undefined) {
            setModeChange(next === base.mode ? undefined : next)
            changeDraft()
          }
        }}>
          {modes.map(option => <option key={option} value={option}>{t(option)}</option>)}
        </select>
      </label>
      {roles.map(role => <EditMaterial key={role} {...{ role, t, add, remove }} view={base}
        materials={selected.filter(item => item.role === role)} disabled={blocked} />)}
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
          {t(busy ? 'editSaving' : 'editSave')}
        </Button>}
    </div>
  </form>
}

function EditMaterial({ role, t, add, remove, view, materials, disabled }: PropsLocale<'videoRemake'> & {
  role: RemakeRole
  view: RemakeEditView
  materials: readonly SelectedMaterial[]
  disabled: boolean
  add: (role: RemakeRole, files: readonly File[]) => void
  remove: (material: SelectedMaterial) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const label = t(materialLabels[role])
  return <div className={css.editField} role="group" aria-label={label}>
    <div className={css.editMaterialHeader}>
      <span>{label}</span>
      <input ref={input} type="file" hidden disabled={disabled} multiple={role !== 'source'}
        accept={role === 'source' ? materialAccept.source : materialAccept.image} onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (files.length > 0) add(role, files)
        }} />
      <Button ref={pick} size="sm" variant="outline" disabled={disabled} onClick={() => { input.current?.click() }}
        aria-label={t(role === 'source' && materials.length > 0 ? 'editReplaceRole' : 'editAddRole', { label })}>
        {t(role === 'source' && materials.length > 0 ? 'editReplace' : 'add')}
      </Button>
    </div>
    {materials.length > 0 && <ul className={css.editFileList}>
      {materials.map((material) => {
        const name = material.file === undefined ? material.name : material.file.name
        return <li key={material.id}>
          {view.revision != null && material.previousIndex !== undefined
            ? <a href={remakeMaterialUrl(view.jobId, view.revision, material.previousIndex)} target="_blank" rel="noreferrer">{name}</a>
            : <span>{name}</span>}
          <Button size="sm" disabled={disabled} aria-label={t('remove', { label: name })}
            onClick={() => {
              remove(material)
              pick.current?.focus({ preventScroll: true })
            }} icon={<IconCloseOutlineRegular size={14} aria-hidden />} />
        </li>
      })}
    </ul>}
  </div>
}
