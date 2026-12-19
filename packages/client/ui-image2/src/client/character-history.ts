/** Browser-local history and draft for the character desk. Images stay in IndexedDB, not the conversation. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'

const DB_NAME = 'dsh-character-desk'
const DB_VERSION = 2
const HISTORY_STORE = 'history'
const DRAFT_STORE = 'draft'
const DRAFT_KEY = 'current'
const LIMIT = 12

/**
 * Create a durable result-batch identity that cannot restart at zero after a page reload.
 * @returns a random v4 UUID string.
 */
export function createCharacterBatchId(): string {
  return randomUUID()
}

/** One saved desk result. */
export interface CharacterHistoryRecord {
  readonly id: string
  readonly createdAt: number
  readonly imageUrl: string
  readonly prompt: string
  readonly summary: string
}

/** One reference image kept with the desk draft. */
export interface CharacterDeskDraftImage {
  readonly id: string
  readonly name: string
  readonly detail: string
  readonly uploaded: boolean
  readonly image: string
}

/** Form state restored when the desk reopens after a refresh. */
export interface CharacterDeskDraft {
  readonly portrait?: CharacterDeskDraftImage
  readonly costume?: CharacterDeskDraftImage
  readonly pose?: CharacterDeskDraftImage
  readonly products: readonly CharacterDeskDraftImage[]
  readonly styleId: string
  readonly ratio: string
  readonly variants: number
  readonly prompt: string
  readonly promptEdited: boolean
}

/** Serialize IndexedDB mutations so concurrent finishes cannot drop earlier rows. */
let writeChain: Promise<void> = Promise.resolve()

function enqueueWrite(work: () => Promise<void>): Promise<void> {
  const next = writeChain.then(work, work)
  writeChain = next.then(() => undefined, () => undefined)
  return next
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(/* plain-error: openDb constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character history unavailable'))
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(HISTORY_STORE)) {
        db.createObjectStore(HISTORY_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE)
      }
    }
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error ?? /* plain-error: openDb constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character history unavailable')) }
  })
}

/**
 * Read saved results, newest first.
 * @returns at most 12 records. An unavailable database returns an empty list.
 */
export async function readCharacterHistory(): Promise<readonly CharacterHistoryRecord[]> {
  try {
    const db = await openDb()
    const rows = await new Promise<CharacterHistoryRecord[]>((resolve, reject) => {
      const request = db.transaction(HISTORY_STORE).objectStore(HISTORY_STORE).getAll()
      request.onsuccess = () => { resolve(request.result as CharacterHistoryRecord[]) }
      request.onerror = () => { reject(request.error ?? /* plain-error: readCharacterHistory constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character history unavailable')) }
    })
    db.close()
    return rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, LIMIT)
  } catch (error: unknown) {
    // The desk still opens when this browser cannot use IndexedDB.
    void error
    return []
  }
}

/**
 * Save one result and keep the newest 12.
 * @param record - image, prompt, and summary.
 */
export async function writeCharacterHistory(record: CharacterHistoryRecord): Promise<void> {
  await enqueueWrite(async () => {
    try {
      const db = await openDb()
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(HISTORY_STORE, 'readwrite')
          const store = tx.objectStore(HISTORY_STORE)
          const request = store.getAll()
          request.onsuccess = () => {
            const existing = request.result as CharacterHistoryRecord[]
            const next = [record, ...existing.filter(item => item.id !== record.id)]
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, LIMIT)
            store.clear()
            for (const item of next) store.put(item)
          }
          tx.oncomplete = () => { resolve() }
          tx.onerror = () => { reject(tx.error ?? /* plain-error: writeCharacterHistory constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character history unavailable')) }
        })
      } finally {
        db.close()
      }
    } catch (error: unknown) {
      // Prefer keeping the on-screen list when this browser cannot use IndexedDB.
      void error
    }
  })
}

function mutateHistory(run: (store: IDBObjectStore) => IDBRequest<undefined>): Promise<void> {
  return enqueueWrite(async () => {
    try {
      const db = await openDb()
      try {
        await new Promise<void>((resolve, reject) => {
          const request = run(db.transaction(HISTORY_STORE, 'readwrite').objectStore(HISTORY_STORE))
          request.onsuccess = () => { resolve() }
          request.onerror = () => { reject(request.error ?? /* plain-error: mutateHistory constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character history unavailable')) }
        })
      } finally {
        db.close()
      }
    } catch (error: unknown) {
      // Prefer keeping the on-screen list when this browser cannot use IndexedDB.
      void error
    }
  })
}

/**
 * Remove every saved result.
 */
export async function clearCharacterHistory(): Promise<void> {
  await mutateHistory(store => store.clear())
}

/**
 * Remove one saved result.
 * @param id - the record id.
 */
export async function deleteCharacterHistory(id: string): Promise<void> {
  await mutateHistory(store => store.delete(id))
}

/**
 * Read the last saved desk form, if any.
 * @returns the draft, or `undefined` when none is stored.
 */
export async function readCharacterDraft(): Promise<CharacterDeskDraft | undefined> {
  try {
    const db = await openDb()
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction(DRAFT_STORE).objectStore(DRAFT_STORE).get(DRAFT_KEY)
      request.onsuccess = () => { resolve(request.result) }
      request.onerror = () => { reject(request.error ?? /* plain-error: readCharacterDraft constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character draft unavailable')) }
    })
    db.close()
    return parseDraft(value)
  } catch (error: unknown) {
    void error
    return undefined
  }
}

/**
 * Replace the saved desk form.
 * @param draft - reference images and generation controls.
 */
export async function writeCharacterDraft(draft: CharacterDeskDraft): Promise<void> {
  await enqueueWrite(async () => {
    try {
      const db = await openDb()
      try {
        await new Promise<void>((resolve, reject) => {
          const request = db.transaction(DRAFT_STORE, 'readwrite').objectStore(DRAFT_STORE).put(draft, DRAFT_KEY)
          request.onsuccess = () => { resolve() }
          request.onerror = () => { reject(request.error ?? /* plain-error: writeCharacterDraft constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('character draft unavailable')) }
        })
      } finally {
        db.close()
      }
    } catch (error: unknown) {
      void error
    }
  })
}

function parseDraft(value: unknown): CharacterDeskDraft | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.styleId !== 'string' || typeof row.ratio !== 'string' || typeof row.prompt !== 'string') return undefined
  if (typeof row.variants !== 'number' || typeof row.promptEdited !== 'boolean') return undefined
  if (!Array.isArray(row.products)) return undefined
  const products: CharacterDeskDraftImage[] = []
  for (const item of row.products) {
    const image = parseDraftImage(item)
    if (image === undefined) return undefined
    products.push(image)
  }
  const portrait = row.portrait === undefined ? undefined : parseDraftImage(row.portrait)
  const costume = row.costume === undefined ? undefined : parseDraftImage(row.costume)
  const pose = row.pose === undefined ? undefined : parseDraftImage(row.pose)
  if (row.portrait !== undefined && portrait === undefined) return undefined
  if (row.costume !== undefined && costume === undefined) return undefined
  if (row.pose !== undefined && pose === undefined) return undefined
  return {
    ...(portrait !== undefined ? { portrait } : {}),
    ...(costume !== undefined ? { costume } : {}),
    ...(pose !== undefined ? { pose } : {}),
    products,
    styleId: row.styleId,
    ratio: row.ratio,
    variants: row.variants,
    prompt: row.prompt,
    promptEdited: row.promptEdited,
  }
}

function parseDraftImage(value: unknown): CharacterDeskDraftImage | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.detail !== 'string') return undefined
  if (typeof row.uploaded !== 'boolean' || typeof row.image !== 'string') return undefined
  if (!/^data:image\/(?:png|jpeg|webp);base64,/i.test(row.image)) return undefined
  return {
    id: row.id,
    name: row.name,
    detail: row.detail,
    uploaded: row.uploaded,
    image: row.image,
  }
}
