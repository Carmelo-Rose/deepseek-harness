// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { classifyFiles, formatTextFiles, readTextFiles } from '../src/client/intake-files.ts'

function textFile(name: string, type: string, text: string | Error): File {
  const file = new File(['fixture'], name, { type })
  Object.defineProperty(file, 'text', { value: () => text instanceof Error ? Promise.reject(text) : Promise.resolve(text) })
  return file
}

describe('composer file intake', () => {
  it('classifies images, text files, and unsupported files', () => {
    const image = new File(['x'], 'pixel.png', { type: 'image/png' })
    const text = textFile('config.YAML', '', 'content')
    const pdf = new File(['x'], 'spec.pdf', { type: 'application/pdf' })
    expect(classifyFiles([image, text, pdf])).toEqual({ images: [image], texts: [text], unsupported: [pdf] })
  })

  it('uses file extensions when a browser supplies a generic MIME type', () => {
    const image = new File(['x'], 'pixel.PNG', { type: 'application/octet-stream' })
    const text = textFile('notes.MD', 'application/octet-stream', 'content')
    expect(classifyFiles([image, text])).toEqual({ images: [image], texts: [text], unsupported: [] })
  })
  it('rejects NUL-containing and unreadable text before draft formatting', async () => {
    const notes = textFile('notes.txt', 'text/plain', 'line one')
    const nul = textFile('nul.log', 'text/plain', 'bad\0text')
    const broken = textFile('broken.txt', 'text/plain', new Error('read failed'))
    const result = await readTextFiles([notes, nul, broken])
    expect(result.accepted).toEqual([{ file: notes, text: 'line one' }])
    expect(result.rejected).toEqual([nul, broken])
    expect(formatTextFiles(result.accepted)).toBe('--- file: notes.txt ---\nline one\n--- end file ---')
  })
})
