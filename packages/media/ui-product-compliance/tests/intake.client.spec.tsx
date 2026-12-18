// @vitest-environment jsdom
/** The compliance mode owns direct Send, shared attachment actions, and inline retry feedback. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  ComposerAttachment, ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState, SubmitOutcome,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { ComplianceChip, type ComplianceChipProps } from '../src/client/ComplianceChip.tsx'
import { COMPLIANCE_USER_PROMPT_PREFIX } from '../src/client/prompt.ts'
import { complianceMaterials } from '../src/client/grouping.ts'
import { createComplianceIntakeState } from '../src/client/intake-state.ts'
import type { ComplianceSubmissionOutcome } from '../src/client/submission.ts'
import { REPORT, SESSION, t } from './fixtures.client.ts'

const FIRST = 'folder-first' as DraftAttachmentId
const SECOND = 'folder-second' as DraftAttachmentId

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function unused(): never { throw new Error('this framework seat is not used by the chip') }

function send(overrides: Partial<ComposerSubmitRequest> = {}): ComposerSubmitRequest {
  return {
    sessionId: SESSION, text: `${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`,
    draftText: `${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`, references: [], attachmentIds: [],
    mode: 'queue', signal: new AbortController().signal,
    composerFocus: { id: 'product-compliance', direct: true }, ...overrides,
  }
}

function folderInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][webkitdirectory]')
  if (input === null) throw new Error('folder input was not rendered')
  return input
}

type HarnessOptions = {
  readonly focus?: string | null
  readonly draft?: string
  readonly attachmentIds?: readonly DraftAttachmentId[]
  readonly addAttachments?: boolean
  readonly folderIds?: readonly DraftAttachmentId[]
  readonly outcome?: ComplianceSubmissionOutcome | Promise<ComplianceSubmissionOutcome>
  readonly listShared?: () => Promise<readonly import('@deepseek-ai/dsh-product-compliance/types').ComplianceSharedListing[]>
  readonly openShared?: (reportId: import('@deepseek-ai/dsh-product-compliance/types').ComplianceReportId) => void
}

function harness(options: HarnessOptions = {}) {
  let focus = options.focus === undefined ? 'product-compliance' : options.focus
  let input: InputState = {
    draft: options.draft ?? '', attachmentIds: options.attachmentIds ?? [], draftRev: 0,
    phase: 'plain', occurrences: [], queue: [],
  }
  let interceptor: ComposerSubmitInterceptor | undefined
  let activation: (() => void) | undefined
  const setDraft = vi.fn((draft: string) => { input = { ...input, draft } })
  const addAttachments = vi.fn((ids: readonly DraftAttachmentId[]) => {
    if (options.addAttachments === false) return false
    input = { ...input, attachmentIds: [...input.attachmentIds, ...ids] }
    return true
  })
  const inputActions: InputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertQuote: () => false, insertText: () => false,
    setDraft, persistDraft: () => undefined, addAttachments, removeAttachment: () => undefined,
    pruneAttachments: () => undefined, submit: unused,
  }
  const setFocus = vi.fn((value: string | null) => { focus = value })
  const focusInput = vi.fn()
  const pickAttachments = vi.fn()
  const originals = new Map<DraftAttachmentId, ComposerAttachment>()
  const createDrafts = vi.fn((files: readonly File[]) => {
    const ids = options.folderIds ?? [FIRST, SECOND]
    files.forEach((file, index) => {
      const id = ids[index]
      if (id !== undefined) originals.set(id, { id, file, kind: 'file',
        ...(file.webkitRelativePath ? { uploadPolicy: 'manual' as const } : {}) })
    })
    return ids
  })
  const releaseDrafts = vi.fn()
  const submit = vi.fn(async (_request: ComposerSubmitRequest, _selection?: import('../src/client/grouping.ts').ComplianceSelection) =>
    await (options.outcome ?? { kind: 'success' as const }))
  const unregister = vi.fn()
  const intake = createComplianceIntakeState()
  const props: ComplianceChipProps = {
    sessionId: SESSION,
    ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
    useSession: unused, useProjection: unused, useConversation: unused, useChat: unused, useTrajectory: unused,
    useInput: select => select(input), inputActions,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
    pickAttachments, setFocus, focusInput,
    registerActivation: (candidate) => { activation = candidate; return () => { activation = undefined } },
    registerSubmitInterceptor: (candidate) => { interceptor = candidate; return unregister },
    submit, createDrafts, releaseDrafts,
    materials: ids => complianceMaterials(ids.map(id => originals.get(id) ?? { id, kind: 'file' as const, file: new File(['x'], `${id}.txt`) })),
    useToolFocus: select => select(focus), useIntake: select => select(intake.state.getSnapshot()),
    takeReview: intake.takeReview, setUncertain: intake.setUncertain, t,
    ...(options.listShared === undefined ? {} : { listShared: options.listShared, openShared: options.openShared }),
  }
  return {
    props, setDraft, addAttachments, setFocus, focusInput, pickAttachments, createDrafts, releaseDrafts,
    submit, unregister, intake,
    activate: () => {
      if (activation === undefined) throw new Error('activation was not registered')
      activation()
    },
    interceptor: () => {
      if (interceptor === undefined) throw new Error('submit interceptor was not registered')
      return interceptor
    },
    setInput: (next: Partial<InputState>) => { input = { ...input, ...next } },
    setFocusValue: (next: string | null) => { focus = next },
  }
}

describe('compliance composer mode', () => {
  it('starts a folder with empty text directly and only opens grouping when requested', async () => {
    const h = harness({ folderIds: [FIRST], outcome: { kind: 'error', text: t('uploadFailed') } })
    const view = render(<ComplianceChip {...h.props} />)
    const file = new File(['original'], 'a.png', { type: 'image/png' })
    Object.defineProperty(file, 'webkitRelativePath', { value: '商品A/详情/a.png' })
    fireEvent.change(folderInput(), { target: { files: [file] } })
    view.rerender(<ComplianceChip {...h.props} />)
    await act(async () => { await h.interceptor()(send({ text: '', draftText: '', attachmentIds: [FIRST] })) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.submit).toHaveBeenCalledWith(expect.objectContaining({ text: '' }), expect.objectContaining({
      groups: [{ name: '商品A', paths: ['商品A/详情/a.png'] }],
    }))
    expect(h.releaseDrafts).not.toHaveBeenCalled()
    h.intake.requestReview()
    let reviewed: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { reviewed = h.interceptor()(send({ text: '', draftText: '', attachmentIds: [FIRST] })) })
    expect(screen.getByRole('dialog', { name: t('organizer.title') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('organizer.cancel') }))
    await expect(reviewed).resolves.toEqual({ kind: 'error' })
    expect(h.submit).toHaveBeenCalledOnce()
  })

  it('keeps a folder start blocked after an uncertain admission and a composer remount', async () => {
    const h = harness({ folderIds: [FIRST], outcome: { kind: 'error', uncertain: true, text: t('submit.unknownOutcome') } })
    const view = render(<ComplianceChip {...h.props} />)
    const file = new File(['original'], 'a.png')
    Object.defineProperty(file, 'webkitRelativePath', { value: '商品A/a.png' })
    fireEvent.change(folderInput(), { target: { files: [file] } })
    view.rerender(<ComplianceChip {...h.props} />)
    await act(async () => { await h.interceptor()(send({ attachmentIds: [FIRST] })) })
    view.unmount()
    render(<ComplianceChip {...h.props} />)
    await act(async () => { await h.interceptor()(send({ attachmentIds: [FIRST] })) })
    expect(h.submit).toHaveBeenCalledOnce()
    expect(h.intake.state.getSnapshot().uncertain).toBe(true)
  })

  it('retains an unknown admission after leaving while the Host response is pending', async () => {
    let complete!: (outcome: ComplianceSubmissionOutcome) => void
    const h = harness({ outcome: new Promise<ComplianceSubmissionOutcome>((resolve) => { complete = resolve }) })
    const view = render(<ComplianceChip {...h.props} />)
    let pending: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { pending = h.interceptor()(send()) })
    view.unmount()
    await act(async () => {
      complete({ kind: 'error', uncertain: true, text: t('submit.unknownOutcome') })
      await pending
    })
    render(<ComplianceChip {...h.props} />)
    await act(async () => { await h.interceptor()(send()) })
    expect(h.submit).toHaveBeenCalledOnce()
    expect(h.intake.state.getSnapshot().uncertain).toBe(true)
  })

  it('returns the captured draft and attachments unchanged when grouping is cancelled', async () => {
    const h = harness({ attachmentIds: [FIRST] })
    render(<ComplianceChip {...h.props} />)
    let result: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { result = h.interceptor()(send({ attachmentIds: [FIRST] })) })
    expect(screen.getByRole('dialog', { name: t('organizer.title') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('organizer.cancel') }))
    await expect(result).resolves.toEqual({ kind: 'error' })
    expect(h.submit).not.toHaveBeenCalled()
    expect(h.setDraft).not.toHaveBeenCalled()
    expect(h.releaseDrafts).not.toHaveBeenCalled()
    expect(h.setFocus).not.toHaveBeenCalled()
  })

  it('cancels grouping when the composer switches modes and rejects a second pending send', async () => {
    const h = harness({ attachmentIds: [FIRST] })
    const view = render(<ComplianceChip {...h.props} />)
    let result: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { result = h.interceptor()(send({ attachmentIds: [FIRST] })) })
    await expect(h.interceptor()(send())).resolves.toEqual({ kind: 'error', text: t('submit.attachmentsBusy') })
    h.setFocusValue('image2')
    view.rerender(<ComplianceChip {...h.props} />)
    await expect(result).resolves.toEqual({ kind: 'error' })
    expect(h.submit).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('registers direct activation for the shared composer tool menu', () => {
    const h = harness({ focus: null, draft: '已有文案' })
    render(<ComplianceChip {...h.props} />)
    act(() => { h.activate() })
    expect(h.setFocus).toHaveBeenCalledWith('product-compliance')
    expect(h.setDraft).toHaveBeenCalledWith(`${COMPLIANCE_USER_PROMPT_PREFIX}\n已有文案`)
    expect(h.focusInput).toHaveBeenCalledOnce()
  })

  it('activates with the fixed sentence, focuses the editor, and exposes file/ZIP and folder actions', () => {
    const h = harness({ focus: null, draft: '已有文案' })
    const view = render(<ComplianceChip {...h.props} />)
    fireEvent.click(screen.getByRole('button', { name: t('composer.open') }))
    expect(h.setFocus).toHaveBeenCalledWith('product-compliance')
    expect(h.setDraft).toHaveBeenCalledWith(`${COMPLIANCE_USER_PROMPT_PREFIX}\n已有文案`)
    expect(h.focusInput).toHaveBeenCalledOnce()

    view.rerender(<ComplianceChip {...h.props} />)
    fireEvent.click(screen.getByRole('button', { name: t('selectFiles') }))
    expect(h.pickAttachments).toHaveBeenCalledOnce()
    const folder = folderInput()
    expect(folder.getAttribute('webkitdirectory')).toBe('')
    const click = vi.spyOn(folder, 'click').mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole('button', { name: t('selectFolder') }))
    expect(click).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: t('close') }))
    expect(h.setFocus).toHaveBeenLastCalledWith(null)
    view.rerender(<ComplianceChip {...h.props} />)
  })

  it('adds supported folder images through shared drafts and preserves their paths', () => {
    const ids = [FIRST, SECOND, 'third' as DraftAttachmentId, 'fourth' as DraftAttachmentId]
    const h = harness({ folderIds: ids })
    const view = render(<ComplianceChip {...h.props} />)
    const images = ['a.jpg', 'b.JPEG', 'c.PNG', 'd.webp'].map((name) => {
      const file = new File(['image'], name)
      Object.defineProperty(file, 'webkitRelativePath', { value: `商品A/主图/${name}` })
      return file
    })
    const other = ['Thumbs.db', 'design.psd', 'notes.txt', 'archive.zip', 'animation.gif'].map((name) => {
      const file = new File(['other'], name)
      Object.defineProperty(file, 'webkitRelativePath', { value: `商品A/${name}` })
      return file
    })
    const unpathed = new File(['other'], 'unpathed.psd')
    fireEvent.change(folderInput(), { target: { files: [...images, ...other, unpathed] } })
    view.rerender(<ComplianceChip {...h.props} />)
    expect(h.createDrafts).toHaveBeenCalledWith(images)
    expect(h.addAttachments).toHaveBeenCalledWith(ids)
    expect(screen.getByRole('button', { name: t('selectFolder') }).textContent)
      .toContain(t('composer.folderCount', { count: 4 }))
    expect(h.releaseDrafts).not.toHaveBeenCalled()
  })

  it('reports a folder without supported images without creating drafts', () => {
    const h = harness()
    render(<ComplianceChip {...h.props} />)
    const file = new File(['x'], 'design.psd')
    Object.defineProperty(file, 'webkitRelativePath', { value: '商品A/design.psd' })
    fireEvent.change(folderInput(), { target: { files: [file] } })
    expect(h.createDrafts).not.toHaveBeenCalled()
    expect(h.addAttachments).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe(t('noFolderImages'))

    const image = new File(['x'], 'a.png')
    Object.defineProperty(image, 'webkitRelativePath', { value: '商品A/a.png' })
    fireEvent.change(folderInput(), { target: { files: [image] } })
    expect(h.createDrafts).toHaveBeenCalledWith([image])
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('takes a dropped folder before the shared composer drop and adds its files like a folder pick', async () => {
    const h = harness({ folderIds: [FIRST, SECOND] })
    render(<ComplianceChip {...h.props} />)
    const shared = vi.fn()
    document.addEventListener('drop', shared)
    const file = new File(['a'], 'a.png')
    const ignored = new File(['x'], 'Thumbs.db')
    const loose = new File(['copy'], 'copy.txt')
    const entry = {
      isFile: false, isDirectory: true, name: '商品A', fullPath: '/商品A',
      createReader: () => {
        let done = false
        return {
          readEntries: (resolve: (entries: unknown[]) => void) => {
            resolve(done ? [] : [
              { isFile: true, isDirectory: false, name: 'a.png', fullPath: '/商品A/a.png', file: (ok: (f: File) => void) => { ok(file) } },
              { isFile: true, isDirectory: false, name: 'Thumbs.db', fullPath: '/商品A/Thumbs.db', file: (ok: (f: File) => void) => { ok(ignored) } },
            ])
            done = true
          },
        }
      },
    }
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', {
      value: { types: ['Files'], items: [
        { kind: 'file', webkitGetAsEntry: () => entry },
        { kind: 'file', webkitGetAsEntry: () => ({ isFile: true, isDirectory: false, name: 'copy.txt', fullPath: '/copy.txt', file: (ok: (f: File) => void) => { ok(loose) } }) },
      ] },
    })
    await act(async () => { document.body.dispatchEvent(drop); await Promise.resolve() })
    document.removeEventListener('drop', shared)
    expect(drop.defaultPrevented).toBe(true)
    expect(shared).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(h.createDrafts).toHaveBeenCalledWith([file, loose]) })
    expect(file.webkitRelativePath).toBe('商品A/a.png')
    expect(h.addAttachments).toHaveBeenCalledWith([FIRST, SECOND])
  })

  it('leaves a drop without folders to the shared composer drop', () => {
    const h = harness()
    render(<ComplianceChip {...h.props} />)
    const shared = vi.fn()
    document.addEventListener('drop', shared)
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', {
      value: { types: ['Files'], items: [{ kind: 'file', webkitGetAsEntry: () => ({ isFile: true, isDirectory: false }) }] },
    })
    document.body.dispatchEvent(drop)
    document.removeEventListener('drop', shared)
    expect(shared).toHaveBeenCalledOnce()
    expect(h.createDrafts).not.toHaveBeenCalled()
  })

  it('releases refused folder drafts and displays an ordinary inline problem', () => {
    const h = harness({ addAttachments: false, folderIds: [FIRST] })
    render(<ComplianceChip {...h.props} />)
    fireEvent.change(folderInput(), {
      target: { files: [new File(['a'], 'a.png')] },
    })
    expect(h.releaseDrafts).toHaveBeenCalledWith([FIRST])
    expect(screen.getByRole('status').textContent).toBe(t('submit.attachmentsBusy'))
    expect(screen.getByRole('button', { name: t('selectFolder') }).textContent).toContain(t('composer.folder'))
  })

  it('returns to chat after success without restoring the fixed sentence or intercepting a follow-up', async () => {
    const h = harness({ draft: '', folderIds: [FIRST] })
    const view = render(<ComplianceChip {...h.props} />)
    const file = new File(['a'], 'a.png')
    Object.defineProperty(file, 'webkitRelativePath', { value: '商品A/主图/a.png' })
    fireEvent.change(folderInput(), {
      target: { files: [file] },
    })
    view.rerender(<ComplianceChip {...h.props} />)
    expect(screen.getByRole('button', { name: t('selectFolder') }).textContent)
      .toContain(t('composer.folderCount', { count: 1 }))

    let result: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { result = h.interceptor()(send({ attachmentIds: [FIRST] })) })
    await act(async () => { await expect(result).resolves.toEqual({ kind: 'success' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.submit.mock.calls[0]?.[1]).toMatchObject({ groups: [{ name: '商品A', paths: ['商品A/主图/a.png'], text: '商品文案' }] })
    expect(h.setDraft).not.toHaveBeenCalled()
    expect(h.setFocus).toHaveBeenLastCalledWith(null)
    view.rerender(<ComplianceChip {...h.props} />)
    expect(screen.queryByRole('button', { name: t('selectFolder') })).toBeNull()
    h.setInput({ draft: '这个商品应该怎么改？', attachmentIds: [] })
    await expect(h.interceptor()(send({
      text: '这个商品应该怎么改？', draftText: '这个商品应该怎么改？',
      composerFocus: { id: null, direct: false },
    }))).resolves.toBeNull()
    expect(h.submit).toHaveBeenCalledOnce()
    expect(h.setDraft).not.toHaveBeenCalled()
  })

  it('preserves a new draft and another selected mode while the inspection is being admitted', async () => {
    let complete: ((outcome: SubmitOutcome) => void) | undefined
    const h = harness({ outcome: new Promise((resolve) => { complete = resolve }) })
    const view = render(<ComplianceChip {...h.props} />)
    const pending = h.interceptor()(send())
    h.setInput({ draft: '新的追问' })
    h.setFocusValue('image2')
    view.rerender(<ComplianceChip {...h.props} />)
    await act(async () => { complete?.({ kind: 'success' }); await pending })
    expect(h.setDraft).not.toHaveBeenCalled()
    expect(h.setFocus).not.toHaveBeenCalled()
  })

  it('turns submission failures into an inline input problem without exposing a technical error', async () => {
    const h = harness({
      draft: `${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://example.com/product`,
      outcome: { kind: 'error', text: t('submit.invalidLink') },
    })
    render(<ComplianceChip {...h.props} />)
    await act(async () => {
      await expect(h.interceptor()(send({
        text: `${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://example.com/product`,
      }))).resolves.toEqual({ kind: 'error' })
    })
    expect(screen.getByRole('status').textContent).toBe(t('submit.invalidLink'))
    expect(document.body.textContent).not.toContain('product-compliance/invalid-link')
    expect(h.setDraft).not.toHaveBeenCalled()
    expect(h.releaseDrafts).not.toHaveBeenCalled()
    expect(h.setFocus).not.toHaveBeenCalled()
  })

  it('declines an earlier ordinary Send and rejects a captured direct Send after mode exit', async () => {
    const h = harness({ focus: 'product-compliance' })
    const view = render(<ComplianceChip {...h.props} />)
    await expect(h.interceptor()(send({ composerFocus: { id: 'image2', direct: true } }))).resolves.toBeNull()
    expect(h.submit).not.toHaveBeenCalled()

    h.setFocusValue(null)
    view.rerender(<ComplianceChip {...h.props} />)
    await expect(h.interceptor()(send())).resolves.toEqual({ kind: 'error', text: t('submit.modeChanged') })
    expect(h.submit).not.toHaveBeenCalled()
    view.unmount()
    expect(h.unregister).toHaveBeenCalledOnce()
  })

  it('lists reports shared with the signed-in account', async () => {
    const openShared = vi.fn()
    const listShared = vi.fn<NonNullable<HarnessOptions['listShared']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ reportId: REPORT, ownerSessionId: SESSION, updatedAt: 1, fix: 1, confirm: 0, unchecked: 2 }])
    const h = harness({ listShared, openShared })
    render(<ComplianceChip {...h.props} />)
    fireEvent.click(screen.getByRole('button', { name: t('forward.received') }))
    expect(await screen.findByText(t('forward.receivedEmpty'))).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog', { name: t('forward.received') })).getByRole('button', { name: t('forward.close') }))
    fireEvent.click(screen.getByRole('button', { name: t('forward.received') }))
    fireEvent.click(await screen.findByRole('button', { name: t('forward.openShared') }))
    expect(openShared).toHaveBeenCalledWith(REPORT)
    cleanup()
    render(<ComplianceChip {...harness({ listShared }).props} />)
    expect(screen.queryByRole('button', { name: t('forward.received') })).toBeNull()
  })

  it('hides itself while another composer mode owns focus', () => {
    const h = harness({ focus: 'image2' })
    const view = render(<ComplianceChip {...h.props} />)
    expect(view.container.childElementCount).toBe(0)
  })
})
