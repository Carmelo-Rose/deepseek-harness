import { describe, expect, it } from 'vitest'
import { videoReverseAvailable, type VideoModelSnapshot } from '../src/client/model-support.ts'

const textOnly: VideoModelSnapshot = {
  current: { provider: 'openrouter', model: 'nemotron' },
  groups: [{ id: 'openrouter', models: [{ id: 'nemotron', inputModalities: ['text'] }] }],
}

describe('videoReverseAvailable', () => {
  it('blocks a disclosed text-only model', () => {
    expect(videoReverseAvailable(textOnly)).toBe(false)
  })

  it('allows an image-capable model and an unknown list', () => {
    expect(videoReverseAvailable({
      current: { provider: 'openrouter', model: 'vision' },
      groups: [{ id: 'openrouter', models: [{ id: 'vision', inputModalities: ['text', 'image'] }] }],
    })).toBe(true)
    expect(videoReverseAvailable({
      current: { provider: 'openrouter', model: 'plain' },
      groups: [{ id: 'openrouter', models: [{ id: 'plain' }] }],
    })).toBe(true)
    expect(videoReverseAvailable({ current: null, groups: [] })).toBe(true)
  })

  it('allows a selection the catalog has not listed yet', () => {
    expect(videoReverseAvailable({
      current: { provider: 'openrouter', model: 'missing' },
      groups: textOnly.groups,
    })).toBe(true)
  })
})
