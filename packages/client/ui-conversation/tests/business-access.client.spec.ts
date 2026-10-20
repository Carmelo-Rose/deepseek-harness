// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { BusinessDeveloperAccess } from '../src/client/business-access.ts'

const account = (role: unknown, console = false) => new Response(JSON.stringify({ name: 'tenant', role, console }), {
  headers: { 'content-type': 'application/json' },
})

describe('Gateway business developer access', () => {
  it('fails closed until an authenticated business admin role arrives, without trusting Console access', async () => {
    let answer!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { answer = resolve }))
    const access = new BusinessDeveloperAccess(fetcher)
    expect(access.allowed.getSnapshot()).toBe(false)
    const pending = access.refresh()
    answer(account('member', true))
    await pending
    expect(access.allowed.getSnapshot()).toBe(false)
  })

  it('grants only the business admin role and clears it before a refresh', async () => {
    let role: unknown = 'admin'
    const access = new BusinessDeveloperAccess(async () => account(role))
    await access.refresh()
    expect(access.allowed.getSnapshot()).toBe(true)
    role = 'member'
    await access.refresh()
    expect(access.allowed.getSnapshot()).toBe(false)
    role = undefined
    await access.refresh()
    expect(access.allowed.getSnapshot()).toBe(false)
  })

  it('ignores an older admin response after a newer member answer', async () => {
    const answers: Array<(response: Response) => void> = []
    const access = new BusinessDeveloperAccess(() => new Promise<Response>(resolve => { answers.push(resolve) }))
    const old = access.refresh()
    const current = access.refresh()
    answers[1]?.(account('member'))
    await current
    answers[0]?.(account('admin'))
    await old
    expect(access.allowed.getSnapshot()).toBe(false)
  })

  it('retains standalone controls but closes on a Gateway identity failure', async () => {
    const standalone = new BusinessDeveloperAccess(async input => input === '__gw/whoami'
      ? new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
      : new Response('<html></html>', { headers: { 'content-type': 'text/html' } }))
    await standalone.refresh()
    expect(standalone.allowed.getSnapshot()).toBe(true)

    const failed = new BusinessDeveloperAccess(async input => input === '__gw/whoami'
      ? new Response('failed', { status: 503 })
      : new Response(JSON.stringify({ gateway: true }), { headers: { 'content-type': 'application/json' } }))
    await failed.refresh()
    expect(failed.allowed.getSnapshot()).toBe(false)
  })
})
