import { afterEach, describe, expect, it, vi } from 'vitest'
import { composerOccupied } from '../src/client/composer-residue.ts'

afterEach(() => { vi.unstubAllGlobals() })

/** @param entries - localStorage records keyed by the full storage key. */
function storage(entries: Record<string, string>): void {
  const backing = new Map(Object.entries(entries))
  vi.stubGlobal('localStorage', { getItem: (key: string) => backing.get(key) ?? null })
}

describe('composerOccupied', () => {
  it('is false when storage is missing or unusable', () => {
    expect(composerOccupied('missing')).toBe(false)
    storage({ 'dsh.conversation.bad': '{' })
    expect(composerOccupied('bad')).toBe(false)
  })

  it('treats draft text, a reference, and a tool mode as residue', () => {
    storage({ 'dsh.conversation.plain': JSON.stringify({ draft: '反推这张图片' }) })
    expect(composerOccupied('plain')).toBe(true)
    vi.unstubAllGlobals()
    storage({ 'dsh.conversation.blank': JSON.stringify({ draft: '  \n' }) })
    expect(composerOccupied('blank')).toBe(false)
    vi.unstubAllGlobals()
    storage({ 'dsh.conversation.refs': JSON.stringify({ draft: { text: '', references: [{ id: '1' }] } }) })
    expect(composerOccupied('refs')).toBe(true)
    vi.unstubAllGlobals()
    storage({ 'dsh.conversation.toolFocus.v1.image': JSON.stringify({ id: 'image2' }) })
    expect(composerOccupied('image')).toBe(true)
    vi.unstubAllGlobals()
    storage({ 'dsh.conversation.toolFocus.v1.empty': JSON.stringify({ id: '' }) })
    expect(composerOccupied('empty')).toBe(false)
  })
})
