/**
 * Tests for the client-side entitlement reading: the absent projection that
 * means unrestricted, the narrowing a present one applies, and the clamping a
 * stored selection needs once an account no longer permits it.
 */

import { describe, expect, it } from 'vitest'
import {
  image2ClampVariants, image2EntitlementsOf, image2FallbackSelection, isImage2SelectionPermitted,
} from '../src/client/entitlements.ts'
import { IMAGE2_MODEL_CHOICES, IMAGE2_VARIANT_COUNTS } from '../src/client/constants.ts'

describe('reading the projection', () => {
  it('treats an absent projection as unrestricted', () => {
    const entitlements = image2EntitlementsOf(undefined)
    expect(entitlements.models).toEqual([...IMAGE2_MODEL_CHOICES])
    expect(entitlements.variants).toEqual([...IMAGE2_VARIANT_COUNTS])
    expect(entitlements.hdSizes).toEqual(['2K', '4K'])
  })

  it('treats a key the projection omits as unrestricted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(entitlements.models).toEqual(['gpt-image-2.5'])
    expect(entitlements.variants).toEqual([...IMAGE2_VARIANT_COUNTS])
  })

  it('narrows in display order, not projection order', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5-sunburst', 'gpt-image-2.5'],
    })
    expect(entitlements.models).toEqual(['gpt-image-2.5', 'gpt-image-2.5-sunburst'])
  })

  it('matches numeric counts through their stringified wire form', () => {
    const entitlements = image2EntitlementsOf({ 'image2.variants': ['1', '4'] })
    expect(entitlements.variants).toEqual([1, 4])
  })

  it('narrows to nothing when the projection permits nothing', () => {
    expect(image2EntitlementsOf({ 'image2.model': [] }).models).toEqual([])
  })
})

describe('clamping a stored selection', () => {
  it('keeps a selection that is still permitted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.5', quality: 'standard' }, entitlements)).toBe(true)
  })

  it('rejects a model that is no longer permitted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' }, entitlements))
      .toBe(false)
  })

  it('rejects an HD size that is no longer permitted even when its model is', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5-sunburst'], 'image2.hdSize': ['2K'],
    })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' }, entitlements))
      .toBe(false)
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' }, entitlements))
      .toBe(true)
  })

  it('falls back to the first permitted model at standard quality', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5-sunburst', 'gpt-image-2.5'],
    })
    expect(image2FallbackSelection(entitlements)).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('falls back to an HD route when the permitted model takes no standard one', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5-sunburst'],
      'image2.hdSize': ['4K'],
    })
    expect(image2FallbackSelection(entitlements)).toEqual({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high',
    })
  })

  it('has no fallback when a permitted model has no permitted route', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5-sunburst'],
      'image2.hdSize': [],
    })
    expect(image2FallbackSelection(entitlements)).toBeUndefined()
  })
})

describe('clamping the slot count', () => {
  it('keeps a permitted count', () => {
    const entitlements = image2EntitlementsOf({ 'image2.variants': ['1', '2', '4'] })
    expect(image2ClampVariants(4, entitlements)).toBe(4)
  })

  it('drops to the largest permitted count below it', () => {
    const entitlements = image2EntitlementsOf({ 'image2.variants': ['1', '2'] })
    expect(image2ClampVariants(8, entitlements)).toBe(2)
  })

  it('rises to the smallest permitted count when none is below it', () => {
    const entitlements = image2EntitlementsOf({ 'image2.variants': ['4', '6'] })
    expect(image2ClampVariants(1, entitlements)).toBe(4)
  })

  it('has no clamp when nothing is permitted', () => {
    expect(image2ClampVariants(4, image2EntitlementsOf({ 'image2.variants': [] }))).toBeUndefined()
  })
})
