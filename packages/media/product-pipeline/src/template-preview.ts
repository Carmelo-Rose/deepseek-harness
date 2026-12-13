/** Authenticated, versioned previews of catalogued template images. */
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import {
  PREVIEW_DISPLAY_EDGE, PREVIEW_IMMUTABLE_CACHE, PREVIEW_NO_STORE, PREVIEW_THUMB_EDGE,
  displayFitsOriginal, encodePreviewWebp, previewRenditionKey, type PreviewRenditionCache,
} from './preview-cache.ts'

/** Host route for template preview images. */
export const PRODUCT_TEMPLATE_PREVIEW_PATH = '/api/product-pipeline/template-preview'

interface Asset { workflow: string; file: string; digest: string }

/** Keeps only preview assets from the latest successfully validated catalog. */
export class TemplatePreviewStore {
  private assets = new Map<string, Asset>()
  private nextRevision = 0
  private publishedRevision = 0

  /**
   * @param renditions - encoded thumbnail and display cache.
   * Omitted encodes every rendition again. Successful responses stay privately cacheable either way,
   * because each URL already names the validated file digest.
   */
  constructor(private readonly renditions?: PreviewRenditionCache) {}

  /** Whether a catalog, including an empty one, has been published. */
  get initialized(): boolean { return this.publishedRevision > 0 }

  /**
   * Build URLs while collecting assets for one catalog read.
   * @returns an isolated builder; publish it only after the catalog succeeds.
   */
  begin(): { url: (workflow: string, file: string, digest: string, thumbnail: boolean) => string
    publish: (choices: readonly { readonly workflowId: string }[]) => boolean } {
    const revision = ++this.nextRevision
    const assets = new Map<string, Asset>()
    return {
      url: (workflow, file, digest, thumbnail) => {
        const asset = { workflow, file, digest }
        assets.set(JSON.stringify([workflow, file, digest]), asset)
        const query = new URLSearchParams({ workflow, file, version: digest })
        if (thumbnail) query.set('thumb', '1')
        return `${PRODUCT_TEMPLATE_PREVIEW_PATH.slice(1)}?${query}`
      },
      publish: (choices) => {
        const visible = new Set(choices.map(choice => choice.workflowId))
        const next = new Map([...assets].filter(([, asset]) => visible.has(asset.workflow)))
        if (revision < this.publishedRevision) return [...next.keys()].every(key => this.assets.has(key))
        this.assets = next
        this.publishedRevision = revision
        return true
      },
    }
  }

  /**
   * Serve a validated catalog asset, rejecting changed files and paths outside the configured root.
   * @param request - image GET or HEAD request.
   * @param root - configured template directory.
   * @returns image bytes or a redacted error.
   */
  async respond(request: Request, root: string): Promise<Response> {
    request.signal.throwIfAborted()
    const errorHeaders = { 'cache-control': PREVIEW_NO_STORE, 'x-content-type-options': 'nosniff' }
    const fail = (status: number): Response => new Response(request.method === 'HEAD' ? null : 'template preview unavailable', { status, headers: errorHeaders })
    const query = new URL(request.url).searchParams
    const workflow = query.get('workflow') ?? ''
    const file = query.get('file') ?? ''
    const digest = query.get('version') ?? ''
    const thumb = query.get('thumb')
    const width = query.get('w')
    const asset = this.assets.get(JSON.stringify([workflow, file, digest]))
    if (asset === undefined || (thumb !== null && thumb !== '1')
      || (width !== null && width !== String(PREVIEW_DISPLAY_EDGE)) || (thumb === '1' && width !== null)) return fail(404)
    try {
      const directory = await realpath(root)
      const absolute = await realpath(path.join(root, asset.workflow, asset.file))
      const relative = path.relative(directory, absolute)
      if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return fail(404)
      const bytes = await readFile(absolute, { signal: request.signal })
      if (createHash('sha256').update(bytes).digest('hex') !== asset.digest) return fail(404)
      const mode = thumb === '1' ? 'thumb' : width !== null ? 'display' : 'file'
      const send = (body: Buffer, type: string): Response => new Response(request.method === 'HEAD' ? null : new Uint8Array(body), {
        headers: { 'cache-control': PREVIEW_IMMUTABLE_CACHE, 'x-content-type-options': 'nosniff', 'content-type': type },
      })
      const fileType = /\.png$/iu.test(file) ? 'image/png' : 'image/jpeg'
      if (mode !== 'file') {
        const key = previewRenditionKey(digest, mode)
        const cached = await this.renditions?.get(key)
        if (cached !== undefined) {
          request.signal.throwIfAborted()
          return send(cached, 'image/webp')
        }
        if (mode === 'display' && await displayFitsOriginal(bytes)) {
          request.signal.throwIfAborted()
          return send(bytes, fileType)
        }
        const output = await encodePreviewWebp(bytes, mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE, mode === 'thumb' ? 75 : 80)
        request.signal.throwIfAborted()
        await this.renditions?.put(key, output)
        return send(output, 'image/webp')
      }
      request.signal.throwIfAborted()
      return send(bytes, fileType)
    } catch {
      request.signal.throwIfAborted()
      // Filesystem and decode errors may disclose configured Host paths.
      return fail(404)
    }
  }
}
