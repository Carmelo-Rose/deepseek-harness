// @vitest-environment jsdom
/** Folder summaries keep previews optional and preserve original attachment occurrences. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { UserContentAttachment } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ComposerAttachment, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { FolderAttachments, SubmittedFolderAttachments, type FolderAttachmentsProps } from '../src/client/FolderAttachments.tsx'
import { SESSION, t } from './fixtures.client.ts'

const FIRST = 'folder-main' as DraftAttachmentId
const SECOND = 'folder-detail' as DraftAttachmentId
const IMAGE_ID = 'shared-original' as AttachmentId
let createUrl: ReturnType<typeof vi.fn<(blob: Blob | MediaSource) => string>>
let revokeUrl: ReturnType<typeof vi.fn<(url: string) => void>>

beforeEach(() => {
  let sequence = 0
  createUrl = vi.fn(() => `blob:folder-${++sequence}`)
  revokeUrl = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl
    static override revokeObjectURL = revokeUrl
  })
})

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function unused(): never { throw new Error('unused framework seat') }

function standard() {
  return {
    sessionId: SESSION,
    useSession: unused, useProjection: unused, useConversation: unused, useChat: unused, useTrajectory: unused,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
  }
}

function folderAttachment(id: DraftAttachmentId, path: string, data: string): ComposerAttachment {
  const file = new File([data], path.split('/').at(-1)!, { type: 'image/png' })
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return { id, kind: 'file', file, uploadPolicy: 'manual' }
}

function composer(overrides: Partial<FolderAttachmentsProps> = {}) {
  const input: InputState = { draft: '', attachmentIds: [FIRST, SECOND], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
  const submit = vi.fn()
  const inputActions: InputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertQuote: () => false, insertText: () => false,
    setDraft: vi.fn(), persistDraft: vi.fn(), addAttachments: () => true, removeAttachment: vi.fn(),
    pruneAttachments: vi.fn(), submit,
  }
  const onRemoveAttachment = vi.fn()
  const requestReview = vi.fn()
  const renderFactorySlot = vi.fn<FolderAttachmentsProps['renderFactorySlot']>(() => <div data-testid="ordinary-rail" />)
  const attachments = [
    folderAttachment(FIRST, '围巾/主图/main.png', 'one'),
    folderAttachment(SECOND, '围巾/详情/detail.png', 'other'),
  ]
  const props: FolderAttachmentsProps = {
    ...standard(), attachments, uploads: {}, inputActions, useInput: select => select(input),
    useIntake: select => select({ uncertain: false }), requestReview, renderFactorySlot, t,
    onRemoveAttachment, canAcceptDrop: true, canSubmit: true, onAddFiles: vi.fn(), onRetryFile: vi.fn(),
    uploadFailureText: reason => reason,
    ...overrides,
  }
  return { props, attachments, submit, requestReview, onRemoveAttachment, renderFactorySlot }
}

describe('folder composer summaries', () => {
  it('loads previews only on expansion and releases every preview when collapsed or unmounted', () => {
    const h = composer()
    const view = render(<FolderAttachments {...h.props} />)
    expect(screen.getByText('围巾')).toBeTruthy()
    expect(screen.getByText('2 张图片 · 8B')).toBeTruthy()
    expect(view.container.querySelectorAll('img')).toHaveLength(0)
    expect(createUrl).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('folder.view') }))
    expect(screen.getByRole('button', { name: t('folder.hide') }).getAttribute('aria-expanded')).toBe('true')
    expect(view.container.querySelectorAll('img')).toHaveLength(2)
    expect(screen.getByText('围巾/详情/detail.png')).toBeTruthy()
    expect(createUrl.mock.calls.map(([file]) => file)).toEqual(h.attachments.map(attachment => attachment.file))
    fireEvent.click(screen.getByRole('button', { name: t('folder.hide') }))
    expect(view.container.querySelectorAll('img')).toHaveLength(0)
    expect(revokeUrl.mock.calls).toEqual([['blob:folder-1'], ['blob:folder-2']])
    fireEvent.click(screen.getByRole('button', { name: t('folder.view') }))
    view.unmount()
    expect(revokeUrl.mock.calls).toEqual([['blob:folder-1'], ['blob:folder-2'], ['blob:folder-3'], ['blob:folder-4']])
  })

  it('removes the complete folder while passing loose materials to their existing presenter', () => {
    const loose: ComposerAttachment = { kind: 'file', id: 'loose-zip' as DraftAttachmentId, file: new File(['zip'], '商品素材.zip') }
    const h = composer()
    render(<FolderAttachments {...h.props} attachments={[...h.attachments, loose]} />)
    expect(screen.getByTestId('ordinary-rail')).toBeTruthy()
    expect(h.renderFactorySlot).toHaveBeenCalledWith('conversation.attachments.rail', expect.objectContaining({ attachments: [loose] }))
    fireEvent.click(screen.getByRole('button', { name: t('folder.remove') }))
    expect(h.onRemoveAttachment.mock.calls).toEqual([[FIRST], [SECOND]])
  })

  it('uses the shared submit action for an empty-body start and an explicitly requested organizer', () => {
    const h = composer()
    render(<FolderAttachments {...h.props} />)
    fireEvent.click(screen.getByRole('button', { name: t('folder.start') }))
    expect(h.submit).toHaveBeenCalledOnce()
    expect(h.requestReview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('folder.adjust') }))
    expect(h.requestReview).toHaveBeenCalledOnce()
    expect(h.submit).toHaveBeenCalledTimes(2)
  })

  it('reports completed upload counts without loading previews', () => {
    const h = composer({ uploads: {
      [FIRST]: { status: 'ready', receiptId: 'uploaded' as Extract<NonNullable<FolderAttachmentsProps['uploads'][string]>, { status: 'ready' }>['receiptId'] },
      [SECOND]: { status: 'uploading', loaded: 2, total: 5 },
    } })
    render(<FolderAttachments {...h.props} />)
    expect(screen.getByRole('status').textContent).toBe(t('folder.uploading', { done: 1, total: 2 }))
    expect(createUrl).not.toHaveBeenCalled()
  })

  it('keeps both start controls disabled when the shared composer refuses submission', () => {
    const h = composer({ canSubmit: false })
    render(<FolderAttachments {...h.props} />)
    for (const label of ['folder.start', 'folder.adjust'] as const) {
      const button = screen.getByRole('button', { name: t(label) })
      expect(button.hasAttribute('disabled')).toBe(true)
      fireEvent.click(button)
    }
    expect(h.submit).not.toHaveBeenCalled()
    expect(h.requestReview).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('folder.view') }))
    expect(createUrl).toHaveBeenCalledTimes(2)
  })

  it('blocks another inspection and removal when admission has an unknown outcome', () => {
    const h = composer({ useIntake: select => select({ uncertain: true }) })
    render(<FolderAttachments {...h.props} />)
    expect(screen.getByRole('alert').textContent).toBe(t('submit.unknownOutcome'))
    for (const label of ['folder.start', 'folder.adjust', 'folder.remove'] as const) {
      const button = screen.getByRole('button', { name: t(label) })
      expect(button.hasAttribute('disabled')).toBe(true)
      fireEvent.click(button)
    }
    expect(h.submit).not.toHaveBeenCalled()
    expect(h.onRemoveAttachment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('folder.view') }))
    expect(createUrl).toHaveBeenCalledTimes(2)
  })
})

type HistoryProps = PropsRuntime<'conversation.chat.user.attachments'> & PropsRenderFactories & PropsLocale<'productCompliance'>

function history() {
  const { inputActions, useInput } = composer().props
  const image: ImageAttachmentRef = { attachmentId: IMAGE_ID, name: 'same.png', mediaType: 'image/png', bytes: 3, width: 1, height: 1 }
  const first: UserContentAttachment = { type: 'image', contentIndex: 1, image: { attachment: image } }
  const second: UserContentAttachment = { type: 'image', contentIndex: 2, image: { attachment: image } }
  const loose: UserContentAttachment = { type: 'file', contentIndex: 3, file: { attachmentId: 'loose' as AttachmentId, name: '记录.txt', bytes: 4 } }
  const renderFactorySlot = vi.fn<HistoryProps['renderFactorySlot']>(() => <div data-testid="ordinary-message-attachments" />)
  const loadImage = vi.fn(async () => 'blob:durable-image')
  const props: HistoryProps = {
    ...standard(), inputActions, useInput,
    source: {
      kind: 'user', toolFeature: 'product-compliance', folders: [
        { name: '商品一', bytes: 3, materials: [{ contentIndex: 1, attachmentId: IMAGE_ID, relativePath: '商品一/same.png' }] },
        { name: '商品二', bytes: 3, materials: [{ contentIndex: 2, attachmentId: IMAGE_ID, relativePath: '商品二/same.png' }] },
      ],
    },
    attachments: [first, second, loose], loadImage, renderFactorySlot, t,
  }
  return { props, first, second, loose, renderFactorySlot, loadImage }
}

describe('submitted folder summaries', () => {
  it('keeps identical attachment IDs in separate folder occurrences and restores collapsed on remount', () => {
    const h = history()
    const view = render(<SubmittedFolderAttachments {...h.props} />)
    expect(screen.getByText('商品一')).toBeTruthy()
    expect(screen.getByText('商品二')).toBeTruthy()
    expect(h.renderFactorySlot).toHaveBeenCalledWith('conversation.chat.user.attachments.default', expect.objectContaining({ attachments: [h.loose] }))
    expect(h.loadImage).not.toHaveBeenCalled()
    h.renderFactorySlot.mockClear()
    const firstFolder = screen.getByText('商品一').closest('section')!
    fireEvent.click(within(firstFolder).getByRole('button', { name: t('folder.view') }))
    expect(h.renderFactorySlot).toHaveBeenCalledWith('conversation.chat.user.attachments.default', expect.objectContaining({ attachments: [h.first] }))
    expect(h.renderFactorySlot).not.toHaveBeenCalledWith('conversation.chat.user.attachments.default', expect.objectContaining({ attachments: [h.first, h.second] }))
    const secondFolder = screen.getByText('商品二').closest('section')!
    fireEvent.click(within(secondFolder).getByRole('button', { name: t('folder.view') }))
    expect(h.renderFactorySlot).toHaveBeenCalledWith('conversation.chat.user.attachments.default', expect.objectContaining({ attachments: [h.second] }))
    view.unmount()
    h.renderFactorySlot.mockClear()
    render(<SubmittedFolderAttachments {...h.props} />)
    expect(screen.queryByRole('button', { name: t('folder.hide') })).toBeNull()
    expect(h.renderFactorySlot).toHaveBeenCalledTimes(1)
    expect(h.renderFactorySlot).toHaveBeenCalledWith('conversation.chat.user.attachments.default', expect.objectContaining({ attachments: [h.loose] }))
  })
})
