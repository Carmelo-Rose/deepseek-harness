/** Search behavior on dense and sparse gram candidates. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { MediaLibrarySqliteStore } from '../src/sqlite-store.ts'
import { PERSONAL_SOURCE_ID, type MediaAssetRecord } from '../src/types.ts'

function makeAsset(index: number): MediaAssetRecord {
  const id = `asset-${String(index).padStart(4, '0')}`
  return {
    id: id as MediaAssetRecord['id'],
    sourceId: 'synthetic' as MediaAssetRecord['sourceId'],
    scope: 'tenant',
    kind: 'image',
    role: index % 2 === 0 ? 'product' : 'general',
    origin: 'manual-upload',
    name: index % 100 === 0 ? `稀有商品图-${index}` : `新品商品图-${index}`,
    mediaType: 'image/jpeg',
    bytes: 32_000 + index,
    contentKey: `synthetic-${id}`,
    version: 'synthetic-v1',
    storage: {
      kind: 'image-attachment',
      ref: {
        attachmentId: `synthetic-${id}` as AttachmentId,
        mediaType: 'image/jpeg',
        bytes: 32_000,
        width: 1200,
        height: 1200,
      },
    },
    favorite: index % 10 === 0,
    pinnedSubject: false,
    tags: [],
    collectionIds: [],
    createdAt: 1_700_000_000_000 + index,
    updatedAt: 1_700_000_000_000 + index,
  }
}

it('keeps dense and sparse short searches exact, ordered, filtered, and cursor-stable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-media-search-'))
  const store = new MediaLibrarySqliteStore(join(directory, 'media.sqlite'))
  try {
    const assets = Array.from({ length: 400 }, (_, index) => makeAsset(index))
    store.putAssetBatch(assets)

    const newest = [...assets].sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
    const commonQuery = { sourceId: PERSONAL_SOURCE_ID, query: '商品', sort: 'newest' as const, limit: 13 }
    const first = store.list(commonQuery, 50, 50)
    expect(first.total).toBe(400)
    expect(first.items.map(item => item.id)).toEqual(newest.slice(0, 13).map(item => item.id))
    expect(first.nextCursor).toBeDefined()
    const commonCursor = first.nextCursor
    if (commonCursor === undefined) throw new Error('Expected a second common-search page')

    const second = store.list({ ...commonQuery, cursor: commonCursor }, 50, 50)
    expect(second.total).toBe(400)
    expect(second.items.map(item => item.id)).toEqual(newest.slice(13, 26).map(item => item.id))
    expect(second.items.some(item => first.items.some(previous => previous.id === item.id))).toBe(false)

    const filtered = store.list({ query: '商品', roles: ['product'], limit: 20 }, 50, 50)
    expect(filtered.total).toBe(200)
    expect(filtered.items).toHaveLength(20)
    expect(filtered.items.every(item => item.role === 'product')).toBe(true)

    const rareQuery = { query: '稀有', sort: 'oldest' as const, limit: 2 }
    const rareFirst = store.list(rareQuery, 50, 50)
    expect(rareFirst.total).toBe(4)
    expect(rareFirst.items.map(item => item.id)).toEqual(['asset-0000', 'asset-0100'])
    expect(rareFirst.nextCursor).toBeDefined()
    const rareCursor = rareFirst.nextCursor
    if (rareCursor === undefined) throw new Error('Expected a second rare-search page')
    const rareSecond = store.list({ ...rareQuery, cursor: rareCursor }, 50, 50)
    expect(rareSecond.total).toBe(4)
    expect(rareSecond.items.map(item => item.id)).toEqual(['asset-0200', 'asset-0300'])

    expect(store.list({ query: '图', limit: 10 }, 50, 50).total).toBe(400)
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
