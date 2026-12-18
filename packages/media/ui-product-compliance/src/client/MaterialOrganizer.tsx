/** Reviewable product assignments before any inspection is admitted. */
import { useEffect, useRef, useState } from 'react'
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
        return { ...rest, paths: path === undefined ? group.paths
          : [...group.paths.filter(item => item !== path), ...(index === target ? [path] : [])],
        ...(path === undefined ? index === target && text !== undefined ? { text } : {}
          : oldText === undefined ? {} : { text: oldText }) }
      })
    })
  }
  const merge = (): void => {
    const first = selected[0]
    if (first === undefined) return
    const chosen = groups.filter((_, index) => selected.includes(index))
    const target = groups[first]
    if (target === undefined) return
    const text = chosen.find(item => item.text !== undefined)?.text
    setGroups(groups.flatMap((group, index) => !selected.includes(index) ? [group] : index === first
      ? [{ ...target, paths: chosen.flatMap(item => item.paths),
        ...(text === undefined ? {} : { text }) }] : []))
    setSelected([])
  }
  const split = (index: number): void => {
    const group = groups[index]
    if (group === undefined) return
    setGroups(groups.flatMap((item, itemIndex) => itemIndex !== index ? [item] : [
      ...group.paths.map(path => ({
        name: materials.find(material => material.relativePath === path)?.attachment.file.name ?? path, paths: [path],
      })),
      ...(group.text === undefined ? [] : [{ name: t('organizer.textProduct'), paths: [], text: group.text }]),
    ]))
    setSelected([])
  }
  const start = async (): Promise<void> => {
    if (submitting.current || !valid) return
    submitting.current = true
    setPending(true)
    setProblem(undefined)
    try { setProblem(await onStart({ materials, groups: populated.map(group => ({ ...group, name: group.name.trim() })) })) }
    finally { submitting.current = false; setPending(false) }
  }
  const assignment = (path: string | undefined, owner: number) => <label className={css.materialAssignment}>
    <span>{t('organizer.assign')}</span><select value={owner} disabled={pending}
      onChange={(event) => { move(path, Number(event.currentTarget.value)) }}>
      {groups.map((group, index) => <option key={index} value={index}>{group.name || t('organizer.unnamed', { count: index + 1 })}</option>)}
    </select>
  </label>
  return <Modal open title={t('organizer.title')} description={t('organizer.scope')} closeLabel={t('close')}
    onClose={() => { if (!pending) onCancel() }} className={css.organizer} contentClassName={css.modalContent}
    footer={<><Button disabled={pending} onClick={onCancel}>{t('organizer.cancel')}</Button>
      <Button variant="primary" disabled={pending || !valid || problem?.uncertain === true} onClick={() => { void start() }}>{t('organizer.start', { count: populated.length })}</Button></>}>
    <p className={css.hint}>{t('organizer.hint')}</p>
    <div className={css.actions}><Button size="sm" disabled={pending || selected.length < 2} onClick={merge}>{t('organizer.merge')}</Button>
      <Button size="sm" disabled={pending} onClick={() => { setGroups(previous => [...previous, { name: t('organizer.unnamed', { count: previous.length + 1 }), paths: [] }]) }}>{t('organizer.add')}</Button></div>
    <fieldset disabled={pending} className={css.organizerGroups}>
      {groups.map((group, index) => <section key={index} className={css.organizerGroup}>
        <div className={css.organizerHeading}><Checkbox label={t('organizer.select', { name: group.name })}
          checked={selected.includes(index)}
          onChange={(checked) => { setSelected(previous => checked ? [...previous, index] : previous.filter(item => item !== index)) }} />
        <Input aria-label={t('organizer.name')} value={group.name} onChange={(event) => {
          const name = event.currentTarget.value
          setGroups(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, name } : item))
        }} /><span>{t('organizer.files', { count: group.paths.length })}</span>
        <Button size="sm" disabled={group.paths.length + (group.text === undefined ? 0 : 1) < 2} onClick={() => { split(index) }}>{t('organizer.split')}</Button></div>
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
