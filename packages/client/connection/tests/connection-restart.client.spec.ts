/** A Host-announced restart reads as `restarting` until a generation is established again. */

import { describe, expect, it, vi } from 'vitest'
import type { ConnectionGenerationSource, ConnectionState } from '../src/client/connection.ts'
import { ConnectionController } from '../src/client/connection.ts'

const FAST = { backoffBaseMs: 10, backoffFactor: 2, backoffMaxMs: 40, generationReadyTimeoutMs: 500 }

const restartError = (): Error => Object.assign(new Error('carrier closed'), { serviceRestart: true })

/** A source that is up until told to go down; going down fails the live generation with the given error. */
function scriptedHost() {
  let down = false
  let failLive: ((error: unknown) => void) | undefined
  const source: ConnectionGenerationSource = (signal, ready) => {
    if (down) return Promise.reject(new Error('refused'))
    ready({ home: '/h' })
    return new Promise<void>((resolve, reject) => {
      failLive = reject
      signal.addEventListener('abort', () => { resolve() }, { once: true })
    })
  }
  return {
    source,
    goDown: (error: unknown) => {
      down = true
      failLive?.(error)
    },
    comeUp: () => { down = false },
  }
}

function track(host: ReturnType<typeof scriptedHost>) {
  const states: ConnectionState[] = []
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const controller = new ConnectionController(host.source, { onStateChange: state => states.push(state) }, FAST)
  controller.start()
  return {
    states,
    controller,
    stop: () => {
      controller.stop()
      warn.mockRestore()
    },
  }
}

const settle = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

describe('host restart state', () => {
  it('stays restarting through failed retries and clears once a generation is established', async () => {
    const host = scriptedHost()
    const run = track(host)
    try {
      await vi.waitFor(() => { expect(run.states).toEqual(['connected']) })
      host.goDown(restartError())
      await vi.waitFor(() => { expect(run.states).toEqual(['connected', 'restarting']) })
      // Retries fail with plain errors that carry no restart mark; the state must not fall back.
      await settle(120)
      expect(run.states).toEqual(['connected', 'restarting'])
      host.comeUp()
      await vi.waitFor(() => { expect(run.states).toEqual(['connected', 'restarting', 'connected']) })
    } finally {
      run.stop()
    }
  })

  it('reads an unannounced loss as plain connecting', async () => {
    const host = scriptedHost()
    const run = track(host)
    try {
      await vi.waitFor(() => { expect(run.states).toEqual(['connected']) })
      host.goDown(new Error('socket reset'))
      await vi.waitFor(() => { expect(run.states).toEqual(['connected', 'connecting']) })
    } finally {
      run.stop()
    }
  })

  it('does not take a restart mark from a value that is not an Error', async () => {
    const host = scriptedHost()
    const run = track(host)
    try {
      await vi.waitFor(() => { expect(run.states).toEqual(['connected']) })
      host.goDown({ serviceRestart: true })
      await vi.waitFor(() => { expect(run.states).toEqual(['connected', 'connecting']) })
    } finally {
      run.stop()
    }
  })

  it('keeps the restart mark across a manual reconnect and an offline spell', async () => {
    const host = scriptedHost()
    const run = track(host)
    try {
      await vi.waitFor(() => { expect(run.states).toEqual(['connected']) })
      host.goDown(restartError())
      await vi.waitFor(() => { expect(run.states).toEqual(['connected', 'restarting']) })
      run.controller.reconnect()
      expect(run.states).toEqual(['connected', 'restarting'])
      run.controller.setNetworkAvailable(false)
      expect(run.states.at(-1)).toBe('disconnected')
      run.controller.setNetworkAvailable(true)
      expect(run.states.at(-1)).toBe('restarting')
      host.comeUp()
      await vi.waitFor(() => { expect(run.states.at(-1)).toBe('connected') })
    } finally {
      run.stop()
    }
  })
})
