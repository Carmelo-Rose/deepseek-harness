// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Image2LayerTask, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Image2LayerNode, image2LayersDefinition as definition } from '../src/client/Image2LayerNode.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const source: ImageAttachmentRef = { attachmentId: 'source' as ImageAttachmentRef['attachmentId'], width: 20, height: 10, mediaType: 'image/png', bytes: 120 }
const task: Image2LayerTask = { source, splitId: 'split' as Image2SplitId, attempt: 1, status: 'running' }
const stack = { source, splitId: 'split', layers: [source], provider: 'google' }
const start = {
  event: { seq: 9, type: 'image2/layer-task', data: task },
  role: 'start', location: { kind: 'unresolved' },
}

describe('layer task replay', () => {
  it('keeps historical results standalone and ignores malformed attachments', () => {
    expect(definition.match({ type: 'image2/layers', data: stack } as never)).toEqual({ id: 'split', role: 'start' })
    expect(definition.match({ type: 'image2/layers', data: { ...stack, layers: [null] } } as never)).toBeNull()
    expect(definition.match({ type: 'image2/layer-task', data: { ...task, attempt: 0 } } as never)).toBeNull()
  })

  it('anchors retries and the final stack at the first accepted attempt', () => {
    expect(definition.match(start.event as never)).toEqual({ id: 'split', role: 'start' })
    let state = definition.start({} as never, start as never, {} as never)
    const update = (type: string, data: object) => {
      const event = { type, data }
      expect(definition.match(event as never)).toEqual({ id: 'split', role: 'update' })
      state = definition.update({ state } as never, { event } as never)
    }
    update('image2/layer-task', { ...task, status: 'failed' })
    update('image2/layer-task', { ...task, attempt: 2 })
    update('image2/layer-task', { ...task, status: 'interrupted' })
    expect(state).toMatchObject({ attempt: 2, status: 'running' })
    update('image2/layers', { ...stack, attempt: 2 })
    update('image2/layer-task', { ...task, attempt: 2, status: 'failed' })
    expect(definition.buildViewNode?.({ state, start, matches: [start], id: 'split', key: 'k' } as never))
      .toMatchObject({ anchorSeq: 9, data: { ...stack, attempt: 2 } })
  })

  it('shows the source and background processing hint without offering a duplicate submission', async () => {
    const connection = createSnapshotStore<string | undefined>('connected')
    const props: Partial<ComponentProps<typeof Image2LayerNode>> = {
      node: {
        key: 'k', kind: 'image2-layers', id: 'split', target: 'chat', anchorSeq: 9,
        location: { kind: 'unresolved' }, visibility: 'visible', data: task,
      },
      useLayerReveal: bindSnapshotSelector(createSnapshotStore<Image2SplitId | null>(null)),
      consumeLayerReveal: () => false,
      t: makeTranslate(zh), useConnectionState: bindSnapshotSelector(connection),
      loadImage: async () => 'blob:source', retryLayerSplit: vi.fn(),
    }
    render(<Image2LayerNode {...props as ComponentProps<typeof Image2LayerNode>} />)
    expect(await screen.findByRole('img', { name: zh['layers.original'] })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(zh['layers.pending'])
    expect(screen.queryByText(/Nano Banana|4K/)).toBeNull()
    expect(screen.getByText(zh['layers.waitHint'])).toBeTruthy()
    expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(false)
    act(() => { connection.set('disconnected') })
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe(zh['layers.syncing'])
    act(() => { connection.set('connected') })
    expect(screen.getByRole('progressbar')).toBeTruthy()
    fireEvent.error(screen.getByRole('img'))
    expect(screen.getByText(zh['layers.previewFailed'])).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('waits for reconnection and requires a click to retry the same interrupted task', async () => {
    const connection = createSnapshotStore<string | undefined>('disconnected')
    const interrupted: Image2LayerTask = { ...task, status: 'interrupted' }
    const retry = vi.fn().mockRejectedValue(new Error('quota exhausted'))
    const props: Partial<ComponentProps<typeof Image2LayerNode>> = {
      node: {
        key: 'k', kind: 'image2-layers', id: 'split', target: 'chat', anchorSeq: 9,
        location: { kind: 'unresolved' }, visibility: 'visible', data: interrupted,
      },
      useLayerReveal: bindSnapshotSelector(createSnapshotStore<Image2SplitId | null>(null)),
      consumeLayerReveal: () => false,
      t: makeTranslate(zh), useConnectionState: bindSnapshotSelector(connection),
      loadImage: async () => 'blob:source', retryLayerSplit: retry,
    }
    render(<Image2LayerNode {...props as ComponentProps<typeof Image2LayerNode>} />)
    expect(screen.getByRole('status').textContent).toBe(zh['layers.syncing'])
    expect(screen.queryByRole('button')).toBeNull()
    act(() => { connection.set('connected') })
    expect(retry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['layers.retry'] }))
    expect(await screen.findByText('quota exhausted')).toBeTruthy()
    expect(retry).toHaveBeenCalledWith(interrupted)
  })
})
