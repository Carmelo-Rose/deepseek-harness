import { describe, expect, it } from 'vitest'
import { imageGenerationSlotFailure } from '../src/slot-result.ts'

describe('imageGenerationSlotFailure', () => {
  it('copies the error source and vendor detail when present', () => {
    expect(imageGenerationSlotFailure(2, 'vendor refused the image', 'vendor', 'raw response')).toEqual({
      index: 2,
      error: 'vendor refused the image',
      errorSource: 'vendor',
      errorDetail: 'raw response',
    })
  })

  it('omits absent optional error fields', () => {
    expect(imageGenerationSlotFailure(0, 'decode failed')).toEqual({
      index: 0,
      error: 'decode failed',
    })
  })
})
