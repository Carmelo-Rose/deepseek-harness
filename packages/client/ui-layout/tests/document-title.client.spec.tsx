// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { DocumentTitle } from '../src/client/DocumentTitle.tsx'

afterEach(() => {
  cleanup()
  document.title = ''
  vi.unstubAllEnvs()
})

describe('DocumentTitle', () => {
  it('projects a durable title and restores the product title', () => {
    document.title = 'stale title'
    const mounted = render(<DocumentTitle productTitle="Baoluo Harness" />)
    expect(document.title).toBe('Baoluo Harness')
    mounted.rerender(<DocumentTitle title="First title" productTitle="Baoluo Harness" />)
    expect(document.title).toBe('First title — Baoluo Harness')
    mounted.rerender(<DocumentTitle title="Revised title" productTitle="Baoluo Harness" />)
    expect(document.title).toBe('Revised title — Baoluo Harness')
    mounted.rerender(<DocumentTitle productTitle="Baoluo Harness" />)
    expect(document.title).toBe('Baoluo Harness')
    mounted.unmount()
    expect(document.title).toBe('Baoluo Harness')
  })

  it('uses the provided product title when no session title is set', () => {
    const mounted = render(<DocumentTitle title="First title" productTitle="Baoluo Harness" />)
    expect(document.title).toBe('First title — Baoluo Harness')
    mounted.unmount()
    expect(document.title).toBe('Baoluo Harness')
  })
})
