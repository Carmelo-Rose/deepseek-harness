import { describe, expect, it } from 'vitest'
import { visibleDemos } from '../src/client/audience.ts'
import type { DemoPage, ReleaseDemo } from '../src/client/demos.ts'

const page = (id: string, requiredFeature?: string): DemoPage => ({
  id, title: { zh: id }, summary: { zh: id }, video: 'demo.mp4', poster: 'poster.jpg',
  ...requiredFeature === undefined ? {} : { requiredFeature },
})

describe('release demo visibility', () => {
  it('shows both conversation cards without granting access to finance demos', () => {
    const demos = new Map<string, ReleaseDemo>([['2026-12-18', { mode: 'card', pages: [
      page('feature-0591bd4ae8'), page('feature-b04def80f0'), page('feature-b98b50d84b'),
    ] }]])
    for (const features of [new Set<string>(), new Set(['image2'])]) {
      expect(visibleDemos(demos, features).get('2026-12-18')?.pages.map(item => item.id))
        .toEqual(['feature-0591bd4ae8', 'feature-b98b50d84b'])
    }
  })

  it('shows approved all-account pages without a feature grant and keeps other pages restricted', () => {
    const demos = new Map<string, ReleaseDemo>([['2026-12-18', { mode: 'card', pages: [
      page('feature-b04def80f0'), page('feature-13a85d2178', 'image2'),
      page('feature-9d8e37ac74'), page('feature-unknown'),
    ] }]])
    const ids = (features: string[]) => visibleDemos(demos, new Set(features)).get('2026-12-18')?.pages.map(item => item.id)
    expect(ids([])).toEqual(['feature-13a85d2178'])
    expect(ids(['invoice-tracking'])).toEqual(['feature-b04def80f0', 'feature-13a85d2178'])
    expect(ids(['image2'])).toEqual(['feature-13a85d2178', 'feature-9d8e37ac74'])
  })
})
