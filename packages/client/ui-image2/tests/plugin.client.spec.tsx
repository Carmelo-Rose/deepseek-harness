// @vitest-environment jsdom
/**
 * Client plugin registration: locale dictionaries plus the keyed
 * `generate_image` toolview, whose inject face resolves images through the
 * conversation service scoped to the rendered session.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  InputActions, InputState, TokenSpan, ToolResultNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
// Export discipline: packages/client/AGENTS.md.
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'
import { GenerateImageRow, type GenerateImageRowProps } from '../src/client/GenerateImageRow.tsx'
import { zh } from '../src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

afterEach(cleanup)

const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

/** Framework seat this surface never reads; a spec that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the generate_image row')
}

/** Framework seats of a session-scope slot component; this row reads none of them. */
const standard: StandardPropsOf<'tool.call.toolview'> = {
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

const ARGS = JSON.stringify({ prompt: 'p' })

const meta = {
  aspectRatio: '1:1',
  variants: 1,
  images: [{
    attachmentId: 'sha256:a',
    mediaType: 'image/png',
    bytes: 3,
    width: 64,
    height: 64,
  }],
  failedSlots: [],
}

const block: ToolResultNode = {
  kind: 'tool-result', seq: 10, time: 2_000, callTime: 1_000, callId: 'c1',
  name: 'generate_image', args: PartialArguments.fromText(ARGS),
  call: { name: 'generate_image', argsRaw: ARGS },
  content: [], isError: false, meta, subCalls: [],
}

describe('ui-image2 client plugin', () => {
  it('keeps the host half empty', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('declares the slot, conversation, locale, and sessions service injections', () => {
    expect(inject).toEqual(['slots', 'conversation', 'locale', 'sessions'])
  })

  it('registers the generate_image toolview and resolves images through the conversation service', async () => {
    const resolveImage = vi.fn(async () => 'blob:resolved')
    const register = vi.fn((_options: unknown, _component: unknown) => () => undefined)
    const locale = { register: vi.fn(() => () => undefined) }
    const slots = {
      inject: vi.fn((_name: string, callback: () => unknown) => callback()),
      register,
    }
    const effects: Array<() => void> = []
    const ctx = {
      conversation: {
        resolveImage,
        toolFocus: { set: vi.fn() },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
        createDrafts: vi.fn(() => []),
        releaseDraftAttachments: vi.fn(),
        input: { for: () => ({ addAttachments: () => true }) },
      },
      sessions: { scope: () => ({}) },
      locale,
      slots,
      plugin: vi.fn(),
      effect: vi.fn((callback: () => () => void) => {
        const dispose = callback()
        effects.push(dispose)
        return dispose
      }),
    }
    apply(ctx as never)

    expect(locale.register).toHaveBeenCalledWith('image2', expect.objectContaining({
      zh: expect.anything() as string, en: expect.anything() as string,
    }))
    expect(slots.inject).toHaveBeenCalledWith('tool.call.toolview', expect.any(Function))
    interface RegisterOptions {
      name: string
      key: string
      locale: string
      inject: (sessionId: string) => {
        loadImage: (attachment: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
        useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
        generateVideoFromImage: (image: ImageAttachmentRef) => Promise<void>
      }
    }
    const options = register.mock.calls[0]?.[0] as RegisterOptions
    const component = register.mock.calls[0]?.[1] as typeof GenerateImageRow
    expect(options).toMatchObject({ name: 'tool.call.toolview', key: 'generate_image', locale: 'image2' })
    expect(component).toBe(GenerateImageRow)
    expect(ctx.plugin).toHaveBeenCalledWith(expect.objectContaining({
      inject: expect.arrayContaining(['remote.image2']) as string[],
    }))

    const face = options.inject('s1')
    const attachment: ImageAttachmentRef = {
      attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png',
      bytes: 3,
      width: 64,
      height: 64,
    }
    await expect(face.loadImage(attachment, 'display')).resolves.toBe('blob:resolved')
    expect(resolveImage).toHaveBeenCalledWith('s1', attachment, 'display')
    expect(typeof face.useAsReference).toBe('function')
    expect(typeof face.generateVideoFromImage).toBe('function')
    await face.generateVideoFromImage(attachment)

    // The registered component renders a settled gallery through the face.
    const t = makeTranslate(zh)
    const rowProps: GenerateImageRowProps = {
      ...standard,
      callId: 'c1', toolName: 'generate_image', block, t, phase: 'result',
      loadImage: face.loadImage,
      useAsReference: face.useAsReference,
      openFile: vi.fn(),
      useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
    }
    render(<GenerateImageRow {...rowProps} />)
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })

    for (const dispose of effects) dispose()
  })
})
