// @vitest-environment jsdom
/** Inserted prompt text can select the first bracket placeholder. */
import { expect, it, onTestFinished } from 'vitest'
import { $getSelection, $isRangeSelection } from 'lexical'
import type { Context } from '@deepseek-ai/cordis'
import { SessionInputShell } from '../src/client/input/facade.ts'

function selectedText(shell: SessionInputShell): string {
  return shell.editor.getEditorState().read(() => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection)) throw new Error('expected a range selection')
    return selection.getTextContent()
  })
}

function shell(): SessionInputShell {
  const created = new SessionInputShell({
    actx: {} as Context,
    defaultSink: () => Promise.resolve({ kind: 'success' as const }),
    commandAttachments: {
      serialize: () => Promise.resolve([]),
      release: () => {},
      unsupportedNotice: token => token,
    },
  })
  const root = document.createElement('div')
  document.body.append(root)
  created.editor.setRootElement(root)
  onTestFinished(() => {
    created.dispose()
    root.remove()
  })
  return created
}

it('selects a placeholder inside inserted slash text', () => {
  const input = shell()
  input.setDraft('/写周报')
  const prompt = '主题是[主题]。'
  const start = prompt.indexOf('[主题]')
  const applied = input.insertText(prompt, {
    start: 0,
    end: input.snapshot.draft.length,
    draftRev: input.snapshot.draftRev,
  }, false, { start, end: start + '[主题]'.length })
  expect(applied).toBe(true)
  expect(input.snapshot.draft).toBe(prompt)
  expect(selectedText(input)).toBe('[主题]')
})

it('keeps the caret after text inserted without a selection', () => {
  const input = shell()
  input.setDraft('/写')
  expect(input.insertText('你好', {
    start: 0, end: input.snapshot.draft.length, draftRev: input.snapshot.draftRev,
  })).toBe(true)
  expect(input.snapshot.draft).toBe('你好')
  expect(selectedText(input)).toBe('')
})

it('inserts text when the requested selection falls outside it', () => {
  const input = shell()
  input.setDraft('/写')
  expect(input.insertText('你好', {
    start: 0, end: input.snapshot.draft.length, draftRev: input.snapshot.draftRev,
  }, false, { start: 0, end: 8 })).toBe(true)
  expect(input.snapshot.draft).toBe('你好')
  expect(selectedText(input)).toBe('')
})

it('ignores a selection that starts past its end or before the text', () => {
  const input = shell()
  input.setDraft('/写')
  const span = { start: 0, end: input.snapshot.draft.length, draftRev: input.snapshot.draftRev }
  expect(input.insertText('你好', span, false, { start: -1, end: 1 })).toBe(true)
  expect(selectedText(input)).toBe('')
  input.setDraft('/写')
  const next = { start: 0, end: input.snapshot.draft.length, draftRev: input.snapshot.draftRev }
  expect(input.insertText('你好', next, false, { start: 2, end: 1 })).toBe(true)
  expect(selectedText(input)).toBe('')
  expect(input.selectSpan(-1, 1)).toBe(false)
})

it('refuses a stale span and an inverted range', () => {
  const input = shell()
  input.setDraft('abc')
  expect(input.insertText('x', { start: 0, end: 1, draftRev: input.snapshot.draftRev + 1 })).toBe(false)
  expect(input.snapshot.draft).toBe('abc')
  expect(input.selectSpan(2, 1)).toBe(false)
  expect(input.selectSpan(0, 1)).toBe(true)
  expect(selectedText(input)).toBe('a')
  input.dispose()
  expect(input.selectSpan(0, 1)).toBe(false)
})
