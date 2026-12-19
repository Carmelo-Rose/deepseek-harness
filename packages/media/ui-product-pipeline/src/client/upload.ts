/**
 * Browser half of original uploads on Hosts without the shared source drive:
 * one POST per image into a batch, then one Remote commit that swaps the batch
 * in as the product's `原图/`. A failed batch is discarded, never half-applied.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/upload
 */

import type { ProductPipelineUploadCapability } from '@deepseek-ai/dsh-product-pipeline/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'

const IMAGE_NAME = /\.(?:jpe?g|png)$/iu

/** One file the browser picked; `webkitRelativePath` is set for folder picks. */
export interface PickedFile {
  readonly name: string
  readonly size: number
  readonly webkitRelativePath?: string
}

/**
 * Keep the images a run would read. A folder pick that contains `原图/` keeps
 * only that subfolder, so picking the whole product folder uploads exactly its
 * originals and not a previous run's outputs.
 * @param files - files from a file or folder input.
 * @returns JPG/JPEG/PNG files, first one kept per name.
 */
export function pickOriginals<F extends PickedFile>(files: readonly F[]): F[] {
  const inOriginals = (file: F): boolean => (file.webkitRelativePath ?? '').split('/').slice(0, -1).includes('原图')
  const scoped = files.some(inOriginals) ? files.filter(inOriginals) : [...files]
  const seen = new Set<string>()
  return scoped.filter((file) => {
    if (!IMAGE_NAME.test(file.name) || seen.has(file.name)) return false
    seen.add(file.name)
    return true
  })
}

/**
 * Product code implied by a folder pick: the picked folder's own name, unless
 * the operator picked the `原图` folder itself.
 * @param files - files from a folder input.
 * @returns the folder name, or null for plain file picks.
 */
export function folderCode(files: readonly PickedFile[]): string | null {
  const top = files[0]?.webkitRelativePath?.split('/')[0]
  return top === undefined || top === '' || top === '原图' ? null : top
}

/**
 * A v4 UUID for one batch. `crypto.randomUUID` needs a secure context, which
 * a Host reached over plain-HTTP LAN addresses is not.
 * @returns lowercase UUID text.
 */
export function newUploadId(): string {
  return randomUUID()
}

/** Host operations one upload needs. */
export interface ProductUploadTransport {
  /** POST one file's bytes to a document-relative URL. */
  post: (url: string, file: Blob) => Promise<Response>
  /** Swap the batch in; resolves the product path or rejects with the Host reason. */
  commit: (request: { code: string; uploadId: string }) => Promise<string>
  /** Drop the batch after a failure. */
  discard: (request: { code: string; uploadId: string }) => Promise<void>
}

/** Upload route body. */
type UploadHttpResult = { readonly ok: true } | { readonly ok: false; readonly error: { readonly message: string } }

/**
 * Upload one product's originals and commit them as a batch.
 * @param capability - upload route and limits from the Host.
 * @param code - product code typed or implied by the folder pick.
 * @param files - originals from {@link pickOriginals}.
 * @param transport - Host operations.
 * @param onProgress - called after each finished file.
 * @returns the committed product path, as `listCandidates` lists it.
 */
export async function uploadOriginals(
  capability: ProductPipelineUploadCapability,
  code: string,
  files: readonly (Blob & PickedFile)[],
  transport: ProductUploadTransport,
  onProgress: (done: number, total: number) => void,
): Promise<string> {
  const uploadId = newUploadId()
  try {
    let done = 0
    for (const file of files) {
      const query = new URLSearchParams({ code, uploadId, name: file.name })
      const response = await transport.post(`${capability.route}?${query.toString()}`, file)
      const body = await response.json().catch(() => null) as UploadHttpResult | null
      if (body === null || !body.ok) {
        throw /* plain-error: uploadOriginals throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(body?.ok === false ? body.error.message : `HTTP ${String(response.status)}`)
      }
      done += 1
      onProgress(done, files.length)
    }
    return await transport.commit({ code, uploadId })
  } catch (error: unknown) {
    void transport.discard({ code, uploadId }).catch(() => {})
    throw error
  }
}
