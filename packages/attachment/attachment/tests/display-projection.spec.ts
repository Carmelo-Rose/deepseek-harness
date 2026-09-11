import { describe, expect, it } from 'vitest'
import { displayImagePolicy, requestImageDimensions } from '../src/index.ts'
import type { ImageDisplayPolicy } from '../src/index.ts'

const POLICY: ImageDisplayPolicy = { shortEdge: 512, maxPixels: 1_600_000, maxBytes: 256 * 1024 }

/** Dimensions the derived version actually lands on under one display policy. */
function projected(width: number, height: number): { width: number; height: number } {
  return requestImageDimensions(width, height, displayImagePolicy({ width, height }, POLICY).maxPixels)
}

describe('displayImagePolicy', () => {
  it('carries the encoded-byte target through unchanged', () => {
    expect(displayImagePolicy({ width: 4096, height: 4096 }, POLICY).maxBytes).toBe(256 * 1024)
  })

  it('scales an ordinary image down to the short-edge target', () => {
    expect(projected(4096, 4096)).toEqual({ width: 512, height: 512 })
    expect(projected(4096, 3072)).toEqual({ width: 682, height: 512 })
  })

  it('keeps a long strip at the target width down its whole length', () => {
    // A total-pixel budget would narrow this the longer it gets; the short-edge
    // target is what keeps the text in a marketing page readable.
    const strip = projected(2048, 8192)
    expect(strip.width).toBe(512)
    expect(strip.height).toBe(2048)
  })

  it('bounds a panorama the short-edge target cannot bound', () => {
    const panorama = displayImagePolicy({ width: 20_000, height: 400 }, POLICY)
    expect(panorama.maxPixels).toBe(1_600_000)
    expect(projected(20_000, 400).width).toBeLessThan(20_000)
  })

  it('never enlarges an image already smaller than the target', () => {
    expect(projected(64, 64)).toEqual({ width: 64, height: 64 })
    expect(displayImagePolicy({ width: 64, height: 64 }, POLICY).maxPixels).toBe(4096)
  })

  it('keeps a positive pixel budget for a degenerate reference', () => {
    expect(displayImagePolicy({ width: 0, height: 0 }, POLICY).maxPixels).toBe(1)
  })
})
