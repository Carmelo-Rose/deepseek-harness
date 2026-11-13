// @vitest-environment jsdom
/** Product assignments remain explicit and preserve the original upload paths. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComposerAttachment, ComposerFileAttachment, DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComplianceMaterialGroup } from '@deepseek-ai/dsh-product-compliance/types'
import { complianceMaterials, isComplianceFolderMaterial, suggestedComplianceGroups } from '../src/client/grouping.ts'
import { MaterialOrganizer } from '../src/client/MaterialOrganizer.tsx'
import { t } from './fixtures.client.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function folderDraft(path: string): ComposerFileAttachment {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const file = new File(['content'], name)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return { id: path as DraftAttachmentId, kind: 'file', file, uploadPolicy: 'manual' }
}

function material(name: string, path?: string): ComposerAttachment {
  const file = new File(['content'], name)
  if (path !== undefined) Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return { id: name as DraftAttachmentId, kind: 'file', file }
}

describe('product grouping suggestions', () => {
  it('uses visible filenames and folder names, with one group per loose file or ZIP', () => {
    const files = complianceMaterials([material('one.png'), material('two.png'), material('bundle.zip'),
      material('main.png', '商品A/主图/main.png'), material('detail.png', '商品A/详情/detail.png')])
    const groups = suggestedComplianceGroups(files, '商品宣传文案', t('organizer.textProduct'))
    expect(groups.map(group => group.name)).toEqual(['one.png', 'two.png', 'bundle.zip', '商品A', '文案商品'])
    expect(groups[3]?.paths).toEqual(['商品A/主图/main.png', '商品A/详情/detail.png'])
    expect(groups.filter(group => group.text !== undefined)).toEqual([{ name: '文案商品', paths: [], text: '商品宣传文案' }])
  })

  it('separates equal loose filenames without changing folder-relative paths', () => {
    const files = complianceMaterials([material('same.txt'), material('same.txt'), material('same.txt', '目录/same.txt')])
    expect(files.map(file => file.relativePath)).toEqual(['same.txt', 'material-2/same.txt', '目录/same.txt'])
    expect(suggestedComplianceGroups(files, undefined, '文案商品').every(group => group.name !== '')).toBe(true)
    const screenshots = [material('image.png'), material('image.png')].map(attachment => ({ ...attachment, kind: 'image' as const, previewUrl: 'blob:screen' }))
    expect(complianceMaterials(screenshots).map(file => file.relativePath)).toEqual(['material-1/image.png', 'material-2/image.png'])
  })

  it('does not claim folder drafts marked for logo removal', () => {
    const marked = folderDraft('甲/photo.png')
    Object.defineProperty(marked.file, 'dshLogoRemovalDraft', { value: true })
    const owned = folderDraft('乙/photo.png')
    expect(isComplianceFolderMaterial({ attachment: marked, relativePath: '甲/photo.png' })).toBe(false)
    expect(isComplianceFolderMaterial({ attachment: owned, relativePath: '乙/photo.png' })).toBe(true)
  })
})

describe('material organizer', () => {
  const materials = complianceMaterials([material('a.txt'), material('b.zip')])
  const initialGroups = suggestedComplianceGroups(materials, '商品文案', '文案商品')

  it('merges selected products and splits their original files without expanding ZIPs', async () => {
    const onStart = vi.fn(async () => undefined)
    render(<MaterialOrganizer materials={materials} initialGroups={initialGroups} onStart={onStart} onCancel={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('checkbox', { name: t('organizer.select', { name: 'a.txt' }) }))
    fireEvent.click(screen.getByRole('checkbox', { name: t('organizer.select', { name: 'b.zip' }) }))
    fireEvent.click(screen.getByRole('button', { name: t('organizer.merge') }))
    expect(screen.getByRole('button', { name: t('organizer.start', { count: 2 }) })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: t('organizer.split') })[0]!)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('organizer.start', { count: 3 }) })) })
    expect(onStart).toHaveBeenCalledWith({ materials, groups: initialGroups })
  })

  it('assigns copied text once to the chosen product and keeps edits after a start failure', async () => {
    const onStart = vi.fn().mockResolvedValueOnce({ text: t('operationFailed'), uncertain: false }).mockResolvedValueOnce(undefined)
    render(<MaterialOrganizer materials={materials} initialGroups={initialGroups} onStart={onStart} onCancel={vi.fn()} t={t} />)
    fireEvent.change(screen.getAllByRole('combobox')[2]!, { target: { value: '0' } })
    fireEvent.change(screen.getAllByRole('textbox', { name: t('organizer.name') })[0]!, { target: { value: '确认商品 A' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('organizer.start', { count: 2 }) })) })
    expect(screen.getByRole('alert').textContent).toBe(t('operationFailed'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('organizer.start', { count: 2 }) })) })
    const expected: readonly ComplianceMaterialGroup[] = [
      { name: '确认商品 A', paths: ['a.txt'], text: '商品文案' }, { name: 'b.zip', paths: ['b.zip'] },
    ]
    expect(onStart).toHaveBeenNthCalledWith(1, { materials, groups: expected })
    expect(onStart).toHaveBeenNthCalledWith(2, { materials, groups: expected })
  })

  it('cancels without starting or consuming a browser material', () => {
    const onStart = vi.fn(async () => undefined)
    const onCancel = vi.fn()
    render(<MaterialOrganizer materials={materials} initialGroups={initialGroups} onStart={onStart} onCancel={onCancel} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: t('organizer.cancel') }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onStart).not.toHaveBeenCalled()
    expect(materials.map(item => item.attachment.file.name)).toEqual(['a.txt', 'b.zip'])
  })

  it('keeps edited groups but stops retrying an unknown admission outcome', async () => {
    const onStart = vi.fn(async () => ({ text: t('submit.unknownOutcome'), uncertain: true }))
    render(<MaterialOrganizer materials={materials} initialGroups={initialGroups} onStart={onStart} onCancel={vi.fn()} t={t} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('organizer.start', { count: 3 }) })) })
    expect(screen.getByRole('alert').textContent).toBe(t('submit.unknownOutcome'))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t('organizer.start', { count: 3 }) }).disabled).toBe(true)
    expect(onStart).toHaveBeenCalledOnce()
    expect(screen.getAllByRole('textbox', { name: t('organizer.name') })).toHaveLength(3)
  })
})
