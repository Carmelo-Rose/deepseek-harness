// @vitest-environment jsdom
/**
 * generate_image tool-card continue-create: selection dock continue, per-tile
 * reference FAB, empty-JSON title fallback, and mixed job/tool selection
 * semantics (Issue #33 G1–G4).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  InputActions, InputState, TokenSpan, ToolResultNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { responsiveHooks, themeHooks,
  bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
import { GenerateImageRow, type GenerateImageRowProps } from '../src/client/GenerateImageRow.tsx'
import { Image2JobNode, type Image2JobNodeProps } from '../src/client/Image2JobNode.tsx'
import type { Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import {
  clearGallerySelection,
  continueGallerySelection,
  gallerySelectionCanContinue,
} from '../src/client/gallery-selection.ts'
import { zh } from '../src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

afterEach(() => {
  cleanup()
  clearGallerySelection()
  // Drop the process-wide store so a prior test's dock owner cannot block the next.
  delete (globalThis as { __dshImage2GallerySelection__?: unknown }).__dshImage2GallerySelection__
  document.getElementById('image2-selection-dock-host')?.remove()
  vi.unstubAllGlobals()
})

Element.prototype.scrollIntoView = vi.fn()

const t = makeTranslate(zh)
const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

/** Framework seat this surface never reads; a spec that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the generate_image row')
}

/**
 * Framework seats of a session-scope toolview — same kit as
 * `generate-image-row.client.spec.tsx` (`usePanelInfo` from ui-layout's
 * GlobalStandardProps merge, not `useSessionInfo`).
 */
const toolStandard: StandardPropsOf<'tool.call.toolview'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: SID,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(SID))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
  inputActions: {
    captureInsertion: (): TokenSpan => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    insertQuote: () => false,
    setDraft: () => undefined,
    persistDraft: () => undefined,
    addAttachments: () => true,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: () => undefined,
  } satisfies InputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

/** Framework seats of a conversation chat node — same kit as `split-flow.client.spec.tsx`. */
const jobStandard: StandardPropsOf<'conversation.chat.node'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: SID,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(SID))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
  inputActions: toolStandard.inputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

const image = (id: string, over: Partial<ImageAttachmentRef> = {}): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
  name: `${id}.png`,
  ...over,
})

const okMeta = (images: readonly ImageAttachmentRef[]) => ({
  aspectRatio: '1:1',
  variants: images.length,
  images,
  failedSlots: [],
})

const resultNode = (argsRaw: string, meta: unknown): ToolResultNode => ({
  kind: 'tool-result', seq: 10, time: 2_000, callTime: 1_000, callId: 'c1',
  name: 'generate_image', args: PartialArguments.fromText(argsRaw),
  call: { name: 'generate_image', argsRaw },
  content: [], isError: false, meta, subCalls: [],
})

function rowProps(
  block: ToolResultNode,
  useAsReference: GenerateImageRowProps['useAsReference'] = vi.fn(async () => undefined),
): GenerateImageRowProps {
  return {
    ...toolStandard,
    callId: 'c1',
    toolName: 'generate_image',
    phase: 'result',
    block,
    t,
    loadImage: vi.fn(async () => 'blob:qa'),
    useAsReference,
    openFile: vi.fn(),
    useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
  }
}

function jobProps(
  attachmentId: string,
  useAsReference: Image2JobNodeProps['useAsReference'] = vi.fn(async () => undefined),
): Image2JobNodeProps {
  return {
    ...jobStandard,
    openFile: () => undefined,
    inspectCall: undefined,
    inspectRequest: undefined,
    forkAt: () => undefined,
    useTurnData: () => undefined,
    useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
    useGroupAction: () => { throw new Error('unused group action') },
    usePresentation: unused,
    node: {
      key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
      anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
      data: {
        jobId: 'job-mix' as Image2JobId,
        prompt: 'job 卡',
        aspectRatio: '1:1',
        variants: 1,
        status: 'completed',
        settledOnce: true,
        snapshot: {
          slots: [{
            index: 0, status: 'succeeded', attempt: 1,
            image: image(attachmentId),
          }],
          succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
        },
      },
    },
    loadImage: vi.fn(async () => 'blob:job'),
    retrySlot: vi.fn(async () => undefined),
    reedit: vi.fn(async () => ({ kind: 'filled' as const, skippedReferences: 0 })),
    useAsReference,
    saveTemplate: vi.fn(async () => undefined),
    split: {
      detectPanels: vi.fn(async () => []),
      splitPanels: vi.fn(async () => undefined),
    },
    t,
  }
}

describe('generate_image tool-card pick → continue (G1/G2/G3/G4)', () => {
  it('G1: selected tool-card tiles expose continue-create on the selection dock', async () => {
    const useAsReference = vi.fn(async () => undefined)
    render(<GenerateImageRow {...rowProps(resultNode(
      JSON.stringify({ prompt: '挑图续作' }),
      okMeta([image('sha256:a'), image('sha256:b')]),
    ), useAsReference)} />)
    await screen.findByAltText('sha256:a.png')
    await screen.findByAltText('sha256:b.png')
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:a.png' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:b.png' }))
    await waitFor(() => {
      expect(document.querySelector('[data-image2-selection-dock]')).not.toBeNull()
    })
    expect(screen.getByRole('button', { name: '用已选继续创作' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '用已选继续创作' }))
    expect(useAsReference).toHaveBeenCalledWith([
      expect.objectContaining({ attachmentId: 'sha256:a' }),
      expect.objectContaining({ attachmentId: 'sha256:b' }),
    ])
  })

  it('G2: each committed tool-card tile offers continue-as-reference', async () => {
    const useAsReference = vi.fn(async () => undefined)
    render(<GenerateImageRow {...rowProps(resultNode(
      JSON.stringify({ prompt: '单图续作' }),
      okMeta([image('sha256:solo')]),
    ), useAsReference)} />)
    await screen.findByAltText('sha256:solo.png')
    expect(screen.getByRole('button', { name: '作为参考图继续生成：sha256:solo.png' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '作为参考图继续生成：sha256:solo.png' }))
    expect(useAsReference).toHaveBeenCalledWith([
      expect.objectContaining({ attachmentId: 'sha256:solo' }),
    ])
  })

  it('G3: empty JSON argsRaw does not become the visible batch title', () => {
    render(<GenerateImageRow {...rowProps(resultNode('{}', okMeta([image('sha256:empty')])))} />)
    expect(screen.queryByText('{}')).toBeNull()
    expect(screen.getByText('生成图片')).toBeTruthy()
  })

  it('G4: mixed job and tool-card selections continue through one capable owner', async () => {
    const toolContinue = vi.fn<(images: readonly ImageAttachmentRef[]) => Promise<void>>(
      async () => undefined,
    )
    const jobContinue = vi.fn<(images: readonly ImageAttachmentRef[]) => Promise<void>>(
      async () => undefined,
    )
    render(
      <>
        <GenerateImageRow {...rowProps(resultNode(
          JSON.stringify({ prompt: '工具卡' }),
          okMeta([image('sha256:tool')]),
        ), toolContinue)} />
        <Image2JobNode {...jobProps('sha256:job', jobContinue)} />
      </>,
    )
    await screen.findByAltText('sha256:tool.png')
    await screen.findByAltText('sha256:job.png')
    // Rapid cross-gallery clicks: local keys must survive until each gallery's
    // setGallerySelection effect publishes them (retain must not treat
    // unpublished locals as cleared).
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:tool.png' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:job.png' }))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-image2-selection-dock]')).toHaveLength(1)
      expect(document.querySelector('[data-image2-selection-dock]')?.getAttribute('data-image2-selection-count')).toBe('2')
    })
    expect(gallerySelectionCanContinue()).toBe(true)
    expect(screen.getByRole('button', { name: '用已选继续创作' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '用已选继续创作' }))
    // First capable owner receives the whole selection; both owners are capable
    // after the tool-card wiring, so either handoff may run — never a silent no-op.
    const continuer = toolContinue.mock.calls.length > 0 ? toolContinue : jobContinue
    expect(toolContinue.mock.calls.length + jobContinue.mock.calls.length).toBe(1)
    expect(continuer).toHaveBeenCalledWith([
      expect.objectContaining({ attachmentId: 'sha256:tool' }),
      expect.objectContaining({ attachmentId: 'sha256:job' }),
    ])
    expect(continueGallerySelection()).toBe(false)
  })
})
