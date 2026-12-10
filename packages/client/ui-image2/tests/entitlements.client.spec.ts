/**
 * Tests for the client-side entitlement reading: the absent projection that
 * means unrestricted, the narrowing a present one applies, and the clamping a
 * stored selection needs once an account no longer permits it.
 */

import { describe, expect, it } from 'vitest'
import {
  image2ClampVariants, image2EntitlementsOf, image2FallbackSelection, image2PermittedReferenceChoices,
  image2SelectPermittedModel, isImage2SelectionPermitted,
} from '../src/client/entitlements.ts'
import { IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES, image2ReferenceChoices } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_MODEL_CHOICES, IMAGE2_VARIANT_COUNTS } from '../src/client/constants.ts'

describe('reading the projection', () => {
  it('treats an absent projection as unrestricted', () => {
    const entitlements = image2EntitlementsOf(undefined)
    expect(entitlements.models).toEqual([...IMAGE2_MODEL_CHOICES])
    expect(entitlements.variants).toEqual([...IMAGE2_VARIANT_COUNTS])
    expect(entitlements.hdSizes).toEqual(['1K', '2K', '4K'])
    expect(entitlements.referenceModels).toEqual(IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES)
  })

  it('treats a key the projection omits as unrestricted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(entitlements.models).toEqual(['gpt-image-2.5'])
    expect(entitlements.variants).toEqual([...IMAGE2_VARIANT_COUNTS])
    expect(entitlements.referenceModels).toEqual(IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES)
  })

  it('narrows in display order, not projection order', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6-sunburst', 'gpt-image-2.5'],
    })
    expect(entitlements.models).toEqual(['gpt-image-2.5', 'gpt-image-2.6-sunburst'])
  })

  it('omits retired model ids even when the account projection includes them', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2', 'gpt-image-2.5', 'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare'],
      'image2.referenceModel': ['gpt-image-2', 'gpt-image-2.5', 'nano-banana-2', 'nano-banana-2.1'],
    })
    expect(entitlements.models).toEqual(['gpt-image-2.5', 'gpt-image-2.5-sunburst'])
    expect(entitlements.referenceModels).toEqual(['gpt-image-2.5', 'nano-banana-2.1'])
  })

  it('matches numeric counts through their stringified wire form', () => {
    const entitlements = image2EntitlementsOf({ 'image2.variants': ['1', '4'] })
    expect(entitlements.variants).toEqual([1, 4])
  })

  it('narrows to nothing when the projection permits nothing', () => {
    expect(image2EntitlementsOf({ 'image2.model': [] }).models).toEqual([])
  })
})

describe('available reference models', () => {
  it.each(IMAGE2_MODEL_CHOICES)('keeps unrestricted references for primary %s', (primary) => {
    expect(image2PermittedReferenceChoices(primary, image2EntitlementsOf(undefined)))
      .toEqual(image2ReferenceChoices(primary))
  })

  it('keeps reference permissions separate from primary-model permissions and preserves result order', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5'],
      'image2.referenceModel': ['nano-banana-2.1', 'gpt-image-2.5'],
    })
    expect(image2PermittedReferenceChoices('gpt-image-2.6', entitlements))
      .toEqual(['gpt-image-2.5', 'nano-banana-2.1'])
  })

  it('returns no references when the permission list is explicitly empty', () => {
    expect(image2PermittedReferenceChoices('gpt-image-2.5', image2EntitlementsOf({
      'image2.referenceModel': [],
    }))).toEqual([])
  })

  it('excludes references that the current primary does not call', () => {
    const entitlements = image2EntitlementsOf({ 'image2.referenceModel': ['gpt-image-2.5', 'nano-banana-2.1'] })
    expect(image2PermittedReferenceChoices('nano-banana-2.1', entitlements)).toEqual(['gpt-image-2.5'])
    expect(image2PermittedReferenceChoices('gpt-image-2.6', entitlements))
      .toEqual(['gpt-image-2.5', 'nano-banana-2.1'])
  })

  it('requires 2K for Nano Banana 2.1 and 3 references and omits retired Nano Banana 2', () => {
    const references = ['nano-banana-2', 'nano-banana-2.1', 'nano-banana-3']
    const entitlements = image2EntitlementsOf({
      'image2.referenceModel': references,
      'image2.hdSize': ['2K', '4K'],
    })
    expect(image2PermittedReferenceChoices('gpt-image-2.5', entitlements)).toEqual(['nano-banana-2.1', 'nano-banana-3'])
    expect(image2PermittedReferenceChoices('nano-banana-3', entitlements)).toEqual(['nano-banana-2.1'])
    expect(image2PermittedReferenceChoices('gpt-image-2.5', image2EntitlementsOf({
      'image2.referenceModel': ['nano-banana-2'],
    }))).toEqual([])
    expect(image2PermittedReferenceChoices('gpt-image-2.5', image2EntitlementsOf({
      'image2.referenceModel': references, 'image2.hdSize': ['4K'],
    }))).toEqual([])
  })

  it('offers GPT Image 2.6 only when another model is selected and 1K is permitted', () => {
    const granted = image2EntitlementsOf({
      'image2.referenceModel': ['gpt-image-2.5', 'gpt-image-2.6'],
      'image2.hdSize': ['1K', '2K', '4K'],
    })
    expect(image2PermittedReferenceChoices('gpt-image-2.5', granted)).toEqual(['gpt-image-2.6'])
    expect(image2PermittedReferenceChoices('gpt-image-2.6', granted)).toEqual(['gpt-image-2.5'])
    expect(image2PermittedReferenceChoices('gpt-image-2.5', image2EntitlementsOf({
      'image2.referenceModel': ['gpt-image-2.6'],
      'image2.hdSize': ['2K', '4K'],
    }))).toEqual([])
  })
})

describe('clamping a stored selection', () => {
  it('keeps a selection that is still permitted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.5', quality: 'standard' }, entitlements)).toBe(true)
  })

  it('rejects a model that is no longer permitted', () => {
    const entitlements = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.5'] })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' }, entitlements))
      .toBe(false)
  })

  it('rejects an HD size that is no longer permitted even when its model is', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6-sunburst'], 'image2.hdSize': ['2K'],
    })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' }, entitlements))
      .toBe(false)
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' }, entitlements))
      .toBe(true)
  })

  it('falls back to the first permitted model at standard quality', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6-sunburst', 'gpt-image-2.5'],
    })
    expect(image2FallbackSelection(entitlements)).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('falls back to GPT Image 2.6 at 1K only when that size is permitted', () => {
    const permitted = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6'],
      'image2.hdSize': ['1K', '2K', '4K'],
    })
    expect(image2FallbackSelection(permitted)).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, permitted)).toBe(true)
    const withoutOneK = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6'],
      'image2.hdSize': ['2K', '4K'],
    })
    expect(image2FallbackSelection(withoutOneK)).toBeUndefined()
    expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, withoutOneK)).toBe(false)
  })

  it.each(['gpt-image-2.5-sunburst', 'gpt-image-2.6-sunburst'] as const)(
    'defaults %s to 2K and does not treat 1K as runnable, while GPT Image 2.6 still is',
    (model) => {
      const effort = model === 'gpt-image-2.5-sunburst' ? { effort: 'high' } : {}
      const expected = { model, quality: 'hd', size: '2K', ...effort }
      const withOneK = image2EntitlementsOf({ 'image2.model': [model], 'image2.hdSize': ['1K', '2K', '4K'] })
      expect(image2FallbackSelection(withOneK)).toEqual(expected)
      expect(isImage2SelectionPermitted({ model, quality: 'hd', size: '1K' }, withOneK)).toBe(false)
      expect(isImage2SelectionPermitted({ model, quality: 'hd', size: '2K' }, withOneK)).toBe(true)
      const gpt26 = image2EntitlementsOf({ 'image2.model': ['gpt-image-2.6', model], 'image2.hdSize': ['1K', '2K', '4K'] })
      expect(isImage2SelectionPermitted({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, gpt26)).toBe(true)
      const onlyLarge = image2EntitlementsOf({ 'image2.model': [model], 'image2.hdSize': ['2K', '4K'] })
      expect(image2FallbackSelection(onlyLarge)).toEqual(expected)
      expect(image2SelectPermittedModel({ model: 'gpt-image-2.5', quality: 'standard' }, model, onlyLarge))
        .toEqual(expected)
      expect(image2SelectPermittedModel({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, model, onlyLarge))
        .toEqual(expected)
      const none = image2EntitlementsOf({ 'image2.model': [model], 'image2.hdSize': [] })
      expect(image2FallbackSelection(none)).toBeUndefined()
      expect(isImage2SelectionPermitted({ model, quality: 'hd', size: '1K' }, onlyLarge)).toBe(false)
      expect(isImage2SelectionPermitted({ model, quality: 'hd', size: '4K' }, onlyLarge)).toBe(true)
    },
  )

  it('falls back to an HD route when the permitted model takes no standard one', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6-sunburst'],
      'image2.hdSize': ['4K'],
    })
    expect(image2FallbackSelection(entitlements)).toEqual({
      model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K',
    })
  })

  it('selects an HD model at an allowed size without changing its model entitlement', () => {
    const fourKOnly = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5', 'nano-banana-2.1'],
      'image2.hdSize': ['4K'],
    })
    expect(image2SelectPermittedModel({ model: 'gpt-image-2.5', quality: 'standard' }, 'nano-banana-2.1', fourKOnly))
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '4K' })

    const twoKAvailable = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.5', 'nano-banana-2.1'],
      'image2.hdSize': ['2K', '4K'],
    })
    expect(image2SelectPermittedModel({ model: 'gpt-image-2.5', quality: 'standard' }, 'nano-banana-2.1', twoKAvailable))
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    expect(image2SelectPermittedModel({ model: 'gpt-image-2', quality: 'hd', size: '4K' }, 'nano-banana-2.1', twoKAvailable))
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '4K' })
  })

  it('has no fallback when a permitted model has no permitted route', () => {
    const entitlements = image2EntitlementsOf({
      'image2.model': ['gpt-image-2.6-sunburst'],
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
