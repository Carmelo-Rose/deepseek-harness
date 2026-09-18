// @vitest-environment jsdom
/**
 * QA hang repros for 出图 → 挑图 → 批量/续作 on the generate_image tool card.
 *
 * Each `it.fails` encodes the product acceptance that currently hangs. Vitest
 * treats a failing assertion as a pass while the bug remains; once the product
 * fix lands, these cases start failing the suite until `.fails` is removed.
 *
 * See `.agents/qa/ui-image2-generate-pick-continue.zh.md`.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { GenerateImageRow } from '../../src/client/GenerateImageRow.tsx'
import { clearGallerySelection } from '../../src/client/gallery-selection.ts'
import { zh } from '../../src/client/locales.ts'

afterEach(() => {
  cleanup()
  clearGallerySelection()
  document.getElementById('image2-selection-dock-host')?.remove()
  vi.unstubAllGlobals()
})

const t = makeTranslate(zh)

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
  call: { name: 'generate_image', argsRaw },
  content: [], isError: false, meta, subCalls: [],
})

function rowProps(block: unknown) {
  return {
    callId: 'c1',
    toolName: 'generate_image',
    block,
    t,
    loadImage: vi.fn(async () => 'blob:qa'),
    openFile: vi.fn(),
    sessionId: 's1',
    useSessions: () => undefined,
  } as unknown as Parameters<typeof GenerateImageRow>[0]
}

describe('QA hang: generate_image pick → continue (G1/G2/G3)', () => {
  it.fails('G1: selected tool-card tiles expose continue-create on the selection dock', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(
      JSON.stringify({ prompt: '挑图续作' }),
      okMeta([image('sha256:a'), image('sha256:b')]),
    ))} />)
    await screen.findByAltText('sha256:a.png')
    await screen.findByAltText('sha256:b.png')
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:a.png' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：sha256:b.png' }))
    await waitFor(() => {
      expect(document.querySelector('[data-image2-selection-dock]')).not.toBeNull()
    })
    expect(screen.getByRole('button', { name: '用已选继续创作' })).toBeTruthy()
  })

  it.fails('G2: each committed tool-card tile offers continue-as-reference', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(
      JSON.stringify({ prompt: '单图续作' }),
      okMeta([image('sha256:solo')]),
    ))} />)
    await screen.findByAltText('sha256:solo.png')
    expect(screen.getByRole('button', { name: '作为参考图继续生成：sha256:solo.png' })).toBeTruthy()
  })

  it.fails('G3: empty JSON argsRaw does not become the visible batch title', () => {
    render(<GenerateImageRow {...rowProps(resultNode('{}', okMeta([image('sha256:empty')])))} />)
    expect(screen.queryByText('{}')).toBeNull()
    expect(screen.getByText('生成图片')).toBeTruthy()
  })
})
