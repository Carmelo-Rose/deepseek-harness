/** Persisted folder origins are parsed without Host services. */
import { describe, expect, it } from 'vitest'
import { readComplianceSubmissionFolders } from '../src/client/folder-source.ts'

describe('inspection folder source', () => {
  it('retains separate occurrences when two materials share the same attachment id', () => {
    const folders = [
      { name: 'A', bytes: 23, materials: [{ contentIndex: 1, attachmentId: 'same', relativePath: 'A/主图/a.png' }] },
      { name: 'B', bytes: 23, materials: [{ contentIndex: 2, attachmentId: 'same', relativePath: 'B/主图/a.png' }] },
    ]
    expect(readComplianceSubmissionFolders({ kind: 'user', toolFeature: 'product-compliance', folders,
      principal: { kind: 'user', subjectId: 'owner' } })).toEqual(folders)
  })

  it('declines legacy, unrelated, and malformed sources', () => {
    const folder = { name: 'A', bytes: 23, materials: [{ contentIndex: 1, attachmentId: 'same', relativePath: 'A/a.png' }] }
    for (const source of [null, {}, { kind: 'user', toolFeature: 'product-compliance' },
      { kind: 'user', toolFeature: 'image2', folders: [folder] },
      { kind: 'user', toolFeature: 'product-compliance', folders: [] },
      { kind: 'user', toolFeature: 'product-compliance', folders: [{ ...folder, bytes: -1 }] },
      { kind: 'user', toolFeature: 'product-compliance', folders: [{ ...folder, materials: [] }] },
      { kind: 'user', toolFeature: 'product-compliance', folders: [folder, folder] }]) {
      expect(readComplianceSubmissionFolders(source)).toBeUndefined()
    }
  })
})
