/** Guarded draft writes retain user text, inline references and attachments. */
import { expect, it, vi } from 'vitest'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { prefillDraft } from '../src/client/prefill.ts'

function input(overrides: Partial<InputState> = {}) {
  const state: InputState = { draft: '', attachmentIds: [], occurrences: [], phase: 'plain', draftRev: 0, queue: [], ...overrides }
  const setDraft = vi.fn()
  const target = { state: createSnapshotStore(state), setDraft }
  return { target, setDraft }
}

it('fills an empty composer without invoking message admission', () => {
  const { target, setDraft } = input()
  expect(prefillDraft(target, null, '修改请求', false, false)).toBe('filled')
  expect(setDraft).toHaveBeenCalledWith('修改请求')
})
it.each(['adjudicating', 'claimed', 'submitting'] as const)('preserves input during %s', (phase) => {
  const { target, setDraft } = input({ phase })
  expect(prefillDraft(target, null, '请求', false, false)).toBe('occupied')
  expect(setDraft).not.toHaveBeenCalled()
})
it('preserves an existing text draft including whitespace', () => {
  const { target, setDraft } = input({ draft: ' ' })
  expect(prefillDraft(target, null, '请求', false, false)).toBe('occupied')
  expect(setDraft).not.toHaveBeenCalled()
})
it('allows the script-cut focus only during creation', () => {
  const { target } = input()
  expect(prefillDraft(target, 'script-cut', '创建请求', false, true)).toBe('filled')
  expect(prefillDraft(target, 'script-cut', '修改请求', false, false)).toBe('occupied')
  expect(prefillDraft(target, 'another-tool', '创建请求', false, true)).toBe('occupied')
})
it('retains a creation attachment and refuses attachments for sentence modifications', () => {
  const attachmentIds = ['video' as InputState['attachmentIds'][number]]
  const { target, setDraft } = input({ attachmentIds })
  expect(prefillDraft(target, 'script-cut', '创建请求', true, true)).toBe('filled')
  expect(target.state.getSnapshot().attachmentIds).toEqual(attachmentIds)
  setDraft.mockClear()
  expect(prefillDraft(target, null, '修改请求', false, false)).toBe('occupied')
  expect(setDraft).not.toHaveBeenCalled()
  const empty = input()
  expect(prefillDraft(empty.target, null, '创建请求', true, true)).toBe('occupied')
})
