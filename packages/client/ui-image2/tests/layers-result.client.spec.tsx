// @vitest-environment jsdom
/** Result card behavior for preview selection, layer visibility, and PNG downloads. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Image2LayerSplit, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { Image2LayerResult } from '../src/client/Image2Layers.tsx'
import { zh } from '../src/client/locales.ts'

const downloadPng = vi.hoisted(() => vi.fn(async () => undefined))
const savePngBlob = vi.hoisted(() => vi.fn())
vi.mock('../src/client/download-image.ts', () => ({ downloadPng, savePngBlob }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  savePngBlob.mockReset()
  downloadPng.mockReset()
  downloadPng.mockResolvedValue(undefined)
})

const t = makeTranslate(zh)

const image = (id: string, name?: string): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 4,
  width: 8,
  height: 8,
  ...name === undefined ? {} : { name },
})

const stack: Image2LayerSplit = {
  splitId: 'split-1' as Image2SplitId,
  source: image('sha256:source', 'source.png'),
  layers: [image('sha256:bg', 'bg.png'), image('sha256:fg', 'fg.png')],
  provider: 'grsai',
}

describe('Image2LayerResult', () => {
  it('toggles visible layers, restores all, and downloads an individual transparent PNG', async () => {
    const loadImage = vi.fn(async (ref: ImageAttachmentRef, variant: string) => `${variant}:${ref.attachmentId}`)
    render(<Image2LayerResult stack={stack} loadImage={loadImage} t={t} />)

    const preview = await screen.findByRole('img', { name: t('layers.composite') })
    expect(preview.querySelectorAll('img')).toHaveLength(2)
    expect(screen.getByText(t('layers.visibleSummary', { visible: 2, count: 2 }))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('layers.showAll') })).toHaveProperty('disabled', true)

    fireEvent.click(screen.getByRole('button', { name: t('layers.hideLayer', { name: t('layers.foreground', { index: 1 }) }) }))
    expect(preview.querySelectorAll('img')).toHaveLength(1)
    expect(screen.getByRole('button', { name: t('layers.showAll') })).toHaveProperty('disabled', false)

    fireEvent.click(screen.getByRole('button', { name: t('layers.downloadLayerNamed', { name: t('layers.background') }) }))
    await waitFor(() => {
      expect(downloadPng).toHaveBeenCalledWith('original:sha256:bg', 'bg.png', 'image/png')
    })

    fireEvent.click(screen.getByRole('button', { name: t('layers.showAll') }))
    expect(preview.querySelectorAll('img')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: t('layers.original') }))
    expect(screen.getByRole('img', { name: t('layers.original') }).querySelector('img')?.getAttribute('src')).toBe('display:sha256:source')
  })

  it('downloads a PNG composed from only visible layers', async () => {
    const drawImage = vi.fn()
    const canvasSize = vi.fn()
    const bitmap = { close: vi.fn(), width: 2, height: 1 }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      canvasSize(this.width, this.height)
      const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage }
      return context as CanvasRenderingContext2D
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }))
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['layer']))))
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    const loadImage = vi.fn(async (ref: ImageAttachmentRef, variant: string) => `${variant}:${ref.attachmentId}`)
    render(<Image2LayerResult stack={stack} loadImage={loadImage} t={t} />)
    const preview = await screen.findByRole('img', { name: t('layers.composite') })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('layers.hideLayer', { name: t('layers.foreground', { index: 1 }) }) }))
    })

    fireEvent.click(screen.getByRole('button', { name: t('layers.downloadComposite') }))
    await waitFor(() => {
      expect(savePngBlob).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/png' }), t('layers.compositeFilename'))
    })
    expect(loadImage).toHaveBeenCalledWith(stack.layers[0], 'original')
    expect(loadImage).not.toHaveBeenCalledWith(stack.layers[1], 'original')
    expect(canvasSize).toHaveBeenCalledWith(2, 1)
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(preview.querySelectorAll('img')).toHaveLength(1)
  })

  it('disables composite download when every layer is hidden', async () => {
    const loadImage = vi.fn(async (ref: ImageAttachmentRef, variant: string) => `${variant}:${ref.attachmentId}`)
    render(<Image2LayerResult stack={stack} loadImage={loadImage} t={t} />)
    await screen.findByRole('img', { name: t('layers.composite') })

    for (const label of [t('layers.background'), t('layers.foreground', { index: 1 })]) {
      fireEvent.click(screen.getByRole('button', { name: t('layers.hideLayer', { name: label }) }))
    }
    expect(screen.getByRole('button', { name: t('layers.downloadComposite') })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: t('layers.showAll') })).toHaveProperty('disabled', false)
  })
})
