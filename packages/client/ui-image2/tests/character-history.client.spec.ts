// @vitest-environment jsdom
/** Character desk IndexedDB history and draft helpers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearCharacterHistory, createCharacterBatchId, readCharacterDraft, readCharacterHistory, writeCharacterDraft, writeCharacterHistory,
} from '../src/client/character-history.ts'

type StoreMap = Map<IDBValidKey, unknown>

function installMemoryIdb() {
  const history = new Map<IDBValidKey, unknown>()
  const draft = new Map<IDBValidKey, unknown>()
  const stores = new Map<string, StoreMap>([['history', history], ['draft', draft]])

  class MemoryRequest<T> {
    result: T
    error: DOMException | null = null
    onsuccess: ((event: Event) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    constructor(result: T) { this.result = result }
  }

  class MemoryTx {
    oncomplete: ((event: Event) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    error: DOMException | null = null
    private pending = 0

    constructor(private readonly names: string[]) {}

    private request<T>(result: T): MemoryRequest<T> {
      const request = new MemoryRequest(result)
      this.pending += 1
      queueMicrotask(() => {
        request.onsuccess?.(new Event('success'))
        this.pending -= 1
        if (this.pending === 0) this.oncomplete?.(new Event('complete'))
      })
      return request
    }

    objectStore(name: string) {
      const data = stores.get(name)
      if (data === undefined || !this.names.includes(name)) throw new Error(`missing store ${name}`)
      return {
        getAll: () => this.request([...data.values()]),
        get: (key: IDBValidKey) => this.request(data.get(key)),
        put: (value: unknown, key?: IDBValidKey) => {
          const id = key ?? (value as { id: IDBValidKey }).id
          data.set(id, value)
          return this.request(id)
        },
        delete: (key: IDBValidKey) => {
          data.delete(key)
          return this.request(undefined)
        },
        clear: () => {
          data.clear()
          return this.request(undefined)
        },
      }
    }
  }

  class MemoryDb {
    objectStoreNames = { contains(name: string) { return stores.has(name) } }
    createObjectStore(name: string): void {
      if (!stores.has(name)) stores.set(name, new Map())
    }
    transaction(name: string | string[]): MemoryTx {
      return new MemoryTx(typeof name === 'string' ? [name] : [...name])
    }
    close(): void {}
  }

  vi.stubGlobal('indexedDB', {
    open() {
      const request = new MemoryRequest(new MemoryDb())
      queueMicrotask(() => { request.onsuccess?.(new Event('success')) })
      return request
    },
  })
}

beforeEach(() => {
  installMemoryIdb()
})

afterEach(async () => {
  await clearCharacterHistory().catch(() => undefined)
  vi.unstubAllGlobals()
})

describe('character history', () => {
  it('creates a UUID batch id when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.fill(0)
      return bytes
    })
    vi.stubGlobal('crypto', { getRandomValues })

    expect(createCharacterBatchId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(getRandomValues).toHaveBeenCalledOnce()
  })

  it('keeps concurrent writes without dropping earlier rows', async () => {
    await Promise.all([
      writeCharacterHistory({
        id: 'a', createdAt: 1, imageUrl: 'data:image/png;base64,AA==', prompt: 'a', summary: 'a',
      }),
      writeCharacterHistory({
        id: 'b', createdAt: 2, imageUrl: 'data:image/png;base64,AQ==', prompt: 'b', summary: 'b',
      }),
    ])
    expect(await readCharacterHistory()).toEqual([
      { id: 'b', createdAt: 2, imageUrl: 'data:image/png;base64,AQ==', prompt: 'b', summary: 'b' },
      { id: 'a', createdAt: 1, imageUrl: 'data:image/png;base64,AA==', prompt: 'a', summary: 'a' },
    ])
  })

  it('keeps records from separate page mounts under distinct batch ids', async () => {
    const firstMount = createCharacterBatchId()
    const nextMount = createCharacterBatchId()
    expect(nextMount).not.toBe(firstMount)
    for (const [createdAt, id] of [firstMount, nextMount].entries()) {
      await writeCharacterHistory({
        id: `${id}:0`, createdAt, imageUrl: `data:image/png;base64,${String(createdAt)}`,
        prompt: String(createdAt), summary: String(createdAt),
      })
    }
    expect((await readCharacterHistory()).map(item => item.id)).toEqual([`${nextMount}:0`, `${firstMount}:0`])
  })

  it('round-trips the desk draft', async () => {
    await writeCharacterDraft({
      portrait: { id: 'p', name: 'P', detail: '', uploaded: true, image: 'data:image/png;base64,AA==' },
      products: [],
      styleId: 'realistic',
      ratio: '3:4',
      variants: 1,
      prompt: 'hello',
      promptEdited: true,
    })
    expect(await readCharacterDraft()).toEqual({
      portrait: { id: 'p', name: 'P', detail: '', uploaded: true, image: 'data:image/png;base64,AA==' },
      costume: undefined,
      pose: undefined,
      products: [],
      styleId: 'realistic',
      ratio: '3:4',
      variants: 1,
      prompt: 'hello',
      promptEdited: true,
    })
  })
})
