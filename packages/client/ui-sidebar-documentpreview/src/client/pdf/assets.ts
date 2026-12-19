/** Same-version PDF.js worker source and decoder files, loaded on first PDF open. */
import { PDF_PAYLOAD_PATH } from '../../pdf-payload-path.ts'

/** Resource kinds used by PDF.js 6's BinaryDataFactory requests. */
export type PdfAssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'

/** Original filenames mapped to base64, in the same PDF.js version as the worker. */
export type PdfAssetMap = Readonly<Record<PdfAssetKind, Readonly<Record<string, string>>>>

/** Build artifact fetched from {@link PDF_PAYLOAD_PATH} before constructing a Worker. */
export interface PdfPayload {
  /** Exact `pdf.worker.min.mjs` source used as a module Worker Blob. */
  readonly workerSource: string
  /** Font mappings and image decoders keyed as PDF.js BinaryDataFactory requests them. */
  readonly assets: PdfAssetMap
}

/** Public methods required by PDF.js's BinaryDataFactory option. */
export interface PdfBinaryDataFactory {
  /** @param request - PDF.js resource kind and exact filename. @returns independent transferable resource bytes. */
  fetch(request: { readonly kind: PdfAssetKind; readonly filename: string }): Promise<Uint8Array>
}

let cached: PdfPayload | undefined
let inflight: Promise<PdfPayload> | undefined

function isAssetMap(value: unknown): value is PdfAssetMap {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (['cMapUrl', 'standardFontDataUrl', 'wasmUrl'] as const).every((kind) => {
    const files = record[kind]
    if (typeof files !== 'object' || files === null) return false
    return Object.values(files).every(entry => typeof entry === 'string')
  })
}

function parsePayload(value: unknown): PdfPayload {
  if (typeof value !== 'object' || value === null) throw /* plain-error: parsePayload throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('PDF.js payload is not an object')
  const record = value as Record<string, unknown>
  if (typeof record.workerSource !== 'string' || record.workerSource.length === 0) {
    throw /* plain-error: parsePayload throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('PDF.js payload is missing workerSource')
  }
  if (!isAssetMap(record.assets)) throw /* plain-error: parsePayload throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('PDF.js payload is missing assets')
  return { workerSource: record.workerSource, assets: record.assets }
}

function fetchPayload(): Promise<PdfPayload> {
  // The Host registers the absolute route; the browser resolves this document-relative
  // so a page served under an application base still reaches the same route.
  return fetch(PDF_PAYLOAD_PATH.slice(1)).then(async (response) => {
    if (!response.ok) throw /* plain-error: fetchPayload throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`PDF.js payload HTTP ${String(response.status)}`)
    return parsePayload(await response.json())
  })
}

/**
 * Load the Host-served worker and decoder payload once per page.
 * @param signal - optional PDF-open lifetime; abort does not cancel the shared fetch.
 * @returns the parsed payload.
 */
export async function loadPdfPayload(signal?: AbortSignal): Promise<PdfPayload> {
  signal?.throwIfAborted()
  if (cached !== undefined) return cached
  inflight ??= fetchPayload().then((payload) => {
    cached = payload
    return payload
  }).finally(() => { inflight = undefined })
  const payload = await inflight
  signal?.throwIfAborted()
  return payload
}

/**
 * Capture this build's binary assets without network fallbacks to PDF.js CDNs.
 * @param assets - payload base64 resources, read only when a PDF is opened.
 * @returns the constructor passed to PDF.js getDocument.
 */
export function createPdfBinaryDataFactory(assets: PdfAssetMap): new () => PdfBinaryDataFactory {
  return class implements PdfBinaryDataFactory {
    fetch({ kind, filename }: { readonly kind: PdfAssetKind; readonly filename: string }): Promise<Uint8Array> {
      return Promise.resolve().then(() => {
        const files = assets[kind]
        const data = Object.hasOwn(files, filename) ? files[filename] : undefined
        if (data === undefined) throw new Error(`PDF.js asset is not bundled: ${kind}/${filename}`)
        return Uint8Array.from(atob(data), character => character.charCodeAt(0))
      })
    }
  }
}
