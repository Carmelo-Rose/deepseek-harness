// @vitest-environment jsdom
/**
 * Client plugin registration: locale dictionaries plus the keyed
 * `generate_image` toolview, whose inject face resolves images through the
 * conversation service scoped to the rendered session.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
// Export discipline: packages/client/AGENTS.md.
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'
import { GenerateImageRow } from '../src/client/GenerateImageRow.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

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
  call: { name: 'generate_image', argsRaw: ARGS },
  content: [], isError: false, meta, subCalls: [],
}

describe('ui-image2 client plugin', () => {
  it('keeps the host half empty', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('declares the slot, conversation, and locale service injections', () => {
    expect(inject).toEqual(['slots', 'conversation', 'locale'])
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
      conversation: { resolveImage },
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

    expect(locale.register).toHaveBeenCalledWith('image2', { zh: expect.anything() as string, en: expect.anything() as string })
    expect(slots.inject).toHaveBeenCalledWith('tool.call.toolview', expect.any(Function))
    interface RegisterOptions {
      name: string
      key: string
      locale: string
      inject: (sessionId: string) => { loadImage: (attachment: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string> }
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

    // The registered component renders a settled gallery through the face.
    const t = makeTranslate(zh)
    render(<GenerateImageRow
      {...{
        callId: 'c1', toolName: 'generate_image', block, t,
        loadImage: face.loadImage,
        openFile: vi.fn(),
        sessionId: 's1',
        useSessions: () => undefined,
      } as unknown as Parameters<typeof GenerateImageRow>[0]}
    />)
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })

    for (const dispose of effects) dispose()
  })
})
