/** Reviewable product assignments before any inspection is admitted. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Button, Checkbox, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComplianceMaterialGroup } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceMaterial, ComplianceSelection } from './grouping.ts'
import type { ComplianceSubmissionProblem } from './submission.ts'
import css from './compliance.module.css'

/** Organizer-owned edits persist until start succeeds or the user cancels. */
export interface MaterialOrganizerProps extends PropsLocale<'productCompliance'> {
  readonly materials: readonly ComplianceMaterial[]
  readonly initialGroups: readonly ComplianceMaterialGroup[]
  readonly onStart: (selection: ComplianceSelection) => Promise<ComplianceSubmissionProblem | undefined>
  readonly onCancel: () => void
}

/**
 * Let the user name, merge, split, and reassign every captured material.
 * @param props - original files, suggested assignments, and admission callbacks.
 * @returns the shared modal with a confirmed product count.
 */
export function MaterialOrganizer({ materials, initialGroups, onStart, onCancel, t }: MaterialOrganizerProps) {
  const [groups, setGroups] = useState(initialGroups)
  const [selected, setSelected] = useState<readonly number[]>([])
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  const [problem, setProblem] = useState<ComplianceSubmissionProblem | undefined>()
  const populated = groups.filter(group => group.paths.length > 0 || group.text !== undefined)
  const valid = populated.length > 0 && populated.every(group => group.name.trim() !== '')
  const move = (path: string | undefined, target: number): void => {
    setGroups((previous) => {
      const text = path === undefined ? previous.find(group => group.text !== undefined)?.text : undefined
      return previous.map((group, index) => {
        const { text: oldText, ...rest } = group
        let paths = group.paths
        if (path !== undefined) paths = [...group.paths.filter(item => item !== path), ...(index === target ? [path] : [])]
        let extra: { text?: string }
        if (path === undefined) extra = index === target && text !== undefined ? { text } : {}
        else extra = oldText === undefined ? {} : { text: oldText }
        return { ...rest, paths, ...extra }
      })
    })
  }
  const merge = useCallback((): void => {
    const first = selected[0]
    if (first === undefined) return
    const chosen = groups.filter((_, index) => selected.includes(index))
    const target = groups[first]
    if (target === undefined) return
    const text = chosen.find(item => item.text !== undefined)?.text
    setGroups(groups.flatMap((group, index) => {
      if (!selected.includes(index)) return [group]
      if (index !== first) return []
      return [{ ...target, paths: chosen.flatMap(item => item.paths),
        ...(text === undefined ? {} : { text }) }]
    }))
    setSelected([])
  }, [groups, selected])
  const split = useCallback((index: number): void => {
    const group = groups[index]
    if (group === undefined) return
    setGroups(groups.flatMap((item, itemIndex) => {
      if (itemIndex !== index) return [item]
      return [
        ...group.paths.map(path => ({
          name: materials.find(material => material.relativePath === path)?.attachment.file.name ?? path, paths: [path],
        })),
        ...(group.text === undefined ? [] : [{ name: t('organizer.textProduct'), paths: [], text: group.text }]),
      ]
    }))
    setSelected([])
  }, [groups, materials, t])
  const closeModal = useCallback((): void => {
    if (!pending) onCancel()
  }, [onCancel, pending])
  const addGroup = useCallback((): void => {
    setGroups(previous => [...previous, { name: t('organizer.unnamed', { count: previous.length + 1 }), paths: [] }])
  }, [t])
  const start = useCallback((): void => {
    if (submitting.current || !valid) return
    submitting.current = true
    setPending(true)
    setProblem(undefined)
    void (async (): Promise<void> => {
      try { setProblem(await onStart({ materials, groups: populated.map(group => ({ ...group, name: group.name.trim() })) })) }
      finally { submitting.current = false; setPending(false) }
    })()
  }, [materials, onStart, populated, valid])
  const toggleGroup = useCallback((index: number, checked: boolean): void => {
    setSelected(previous => checked ? [...previous, index] : previous.filter(item => item !== index))
  }, [])
  const renameGroup = useCallback((index: number, name: string): void => {
    setGroups(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, name } : item))
  }, [])
  const assignment = (path: string | undefined, owner: number) => <label className={css.materialAssignment}>
    <span>{t('organizer.assign')}</span><select value={owner} disabled={pending}
      onChange={(event) => { move(path, Number(event.currentTarget.value)) }}>
      {groups.map((group, index) => <option key={index} value={index}>{group.name || t('organizer.unnamed', { count: index + 1 })}</option>)}
    </select>
  </label>
  return <Modal open title={t('organizer.title')} description={t('organizer.scope')} closeLabel={t('close')}
    onClose={closeModal} className={css.organizer} contentClassName={css.modalContent}
    footer={<><Button disabled={pending} onClick={onCancel}>{t('organizer.cancel')}</Button>
      <Button variant="primary" disabled={pending || !valid || problem?.uncertain === true}
        onClick={start}>{t('organizer.start', { count: populated.length })}</Button></>}>
    <p className={css.hint}>{t('organizer.hint')}</p>
    <div className={css.actions}><Button size="sm" disabled={pending || selected.length < 2} onClick={merge}>{t('organizer.merge')}</Button>
      <Button size="sm" disabled={pending} onClick={addGroup}>{t('organizer.add')}</Button></div>
    <fieldset disabled={pending} className={css.organizerGroups}>
      {groups.map((group, index) => <section key={index} className={css.organizerGroup}>
        <div className={css.organizerHeading}><GroupCheckbox index={index} checked={selected.includes(index)}
          label={t('organizer.select', { name: group.name })} onToggle={toggleGroup} />
        <GroupNameInput index={index} value={group.name} label={t('organizer.name')} onRename={renameGroup} />
        <span>{t('organizer.files', { count: group.paths.length })}</span>
        <GroupSplitButton index={index} label={t('organizer.split')} onSplit={split}
          disabled={group.paths.length + (group.text === undefined ? 0 : 1) < 2} /></div>
        <ul className={css.organizerMaterials}>{group.paths.map((path) => {
          const material = materials.find(item => item.relativePath === path)
          return <li key={path}>{material !== undefined && <MaterialThumbnail material={material} />}
            <span className={css.materialName}>
              {material?.attachment.file.name ?? path}<small>{path}</small></span>{assignment(path, index)}</li>
        })}{group.text !== undefined && <li><span className={css.materialName}>{t('organizer.copy')}<small>{group.text}</small></span>{assignment(undefined, index)}</li>}</ul>
      </section>)}</fieldset>
    {problem !== undefined && <p className={css.notice} role="alert">{problem.text}</p>}
  </Modal>
}

/** Group selection checkbox with a handler bound to its group index. */
function GroupCheckbox({ index, checked, label, onToggle }: {
  readonly index: number
  readonly checked: boolean
  readonly label: string
  readonly onToggle: (index: number, checked: boolean) => void
}) {
  const toggle = useCallback((next: boolean) => { onToggle(index, next) }, [index, onToggle])
  return <Checkbox label={label} checked={checked} onChange={toggle} />
}

/** Group name field with a change handler bound to its group index. */
function GroupNameInput({ index, value, label, onRename }: {
  readonly index: number
  readonly value: string
  readonly label: string
  readonly onRename: (index: number, name: string) => void
}) {
  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    onRename(index, event.currentTarget.value)
  }, [index, onRename])
  return <Input aria-label={label} value={value} onChange={change} />
}

/** Group split button with a handler bound to its group index. */
function GroupSplitButton({ index, disabled, label, onSplit }: {
  readonly index: number
  readonly disabled: boolean
  readonly label: string
  readonly onSplit: (index: number) => void
}) {
  const click = useCallback(() => { onSplit(index) }, [index, onSplit])
  return <Button size="sm" disabled={disabled} onClick={click}>{label}</Button>
}

/** Browser image previews release their URLs when the assignment is removed. */
function MaterialThumbnail({ material }: { readonly material: ComplianceMaterial }) {
  const [url, setUrl] = useState<string | undefined>()
  const file = material.attachment.file
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const source = URL.createObjectURL(file)
    setUrl(source)
    return () => { URL.revokeObjectURL(source) }
  }, [file])
  return url === undefined ? null : <img className={css.materialThumb} src={url} alt="" />
}
