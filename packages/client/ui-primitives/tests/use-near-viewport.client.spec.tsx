// @vitest-environment jsdom
/** The viewport-deferral primitive as observable tile behavior. */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useNearViewport } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** An `IntersectionObserver` whose deliveries the test drives by hand. */
class IntersectionObserverStub implements IntersectionObserver {
  static instances: IntersectionObserverStub[] = []

  readonly observed = new Set<Element>()
  disconnected = false
  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly scrollMargin = ''
  readonly thresholds: readonly number[] = []

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    IntersectionObserverStub.instances.push(this)
  }

  observe(element: Element): void { this.observed.add(element) }
  unobserve(_element: Element): void {}
  disconnect(): void { this.disconnected = true }
  takeRecords(): IntersectionObserverEntry[] { return [] }

  intersect(element: Element, isIntersecting: boolean): void {
    this.callback(
      [{ target: element, isIntersecting } as IntersectionObserverEntry],
      this,
    )
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  IntersectionObserverStub.instances = []
})

function Tile() {
  const { attach, reached } = useNearViewport('600px')
  return <div ref={attach} data-testid="tile">{reached ? 'loaded' : 'deferred'}</div>
}

describe('useNearViewport', () => {
  it('defers until the element reaches the observed margin, then stops watching', () => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)
    const view = render(<Tile />)
    const tile = view.getByTestId('tile')
    expect(tile.textContent).toBe('deferred')
    const observer = IntersectionObserverStub.instances[0]!
    expect(observer.options?.rootMargin).toBe('600px')
    expect(observer.observed.has(tile)).toBe(true)

    act(() => { observer.intersect(tile, false) })
    expect(view.getByTestId('tile').textContent).toBe('deferred')

    act(() => { observer.intersect(tile, true) })
    expect(view.getByTestId('tile').textContent).toBe('loaded')
    // Reaching the viewport ends the watch: the answer never falls back.
    expect(observer.disconnected).toBe(true)
  })

  it('disconnects when the element unmounts before it is reached', () => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)
    render(<Tile />).unmount()
    expect(IntersectionObserverStub.instances[0]?.disconnected).toBe(true)
  })

  it('reports reached from the first render where the runtime has no observer', () => {
    const view = render(<Tile />)
    expect(view.getByTestId('tile').textContent).toBe('loaded')
    expect(IntersectionObserverStub.instances).toHaveLength(0)
  })
})
