// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { registerWhileUnlocked } from '../src/client/register-while-unlocked.ts'

describe('registerWhileUnlocked', () => {
  it('keeps an entry installed when the lock snapshot is missing', () => {
    let installed = 0
    const stop = registerWhileUnlocked(undefined, () => {
      installed += 1
      return () => { installed -= 1 }
    })
    expect(installed).toBe(1)
    stop()
    expect(installed).toBe(0)
  })

  it('removes the entry while locked and installs it again when the lock clears', () => {
    const locked = createSnapshotStore(true)
    let installed = 0
    const stop = registerWhileUnlocked(locked, () => {
      installed += 1
      return () => { installed -= 1 }
    })
    expect(installed).toBe(0)
    locked.set(true)
    expect(installed).toBe(0)
    locked.set(false)
    expect(installed).toBe(1)
    locked.set(false)
    expect(installed).toBe(1)
    stop()
    expect(installed).toBe(0)
  })
})
