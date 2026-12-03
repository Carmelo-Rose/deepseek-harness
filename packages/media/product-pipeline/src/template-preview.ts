/** Authenticated, versioned previews of catalogued template images. */
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

/** Host route for template preview images. */
export const PRODUCT_TEMPLATE_PREVIEW_PATH = '/api/product-pipeline/template-preview'

interface Asset { workflow: string; file: string; digest: string }

/** Keeps only preview assets from the latest successfully validated catalog. */
export class TemplatePreviewStore {
  private assets = new Map<string, Asset>()
  private nextRevision = 0
  private publishedRevision = 0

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
    const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }
    const fail = (status: number): Response => new Response(request.method === 'HEAD' ? null : 'template preview unavailable', { status, headers })
    const query = new URL(request.url).searchParams
    const workflow = query.get('workflow') ?? ''
    const file = query.get('file') ?? ''
    const digest = query.get('version') ?? ''
    const asset = this.assets.get(JSON.stringify([workflow, file, digest]))
    if (asset === undefined || (query.has('thumb') && query.get('thumb') !== '1')) return fail(404)
    try {
      const directory = await realpath(root)
      const absolute = await realpath(path.join(root, asset.workflow, asset.file))
      const relative = path.relative(directory, absolute)
      if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return fail(404)
      const bytes = await readFile(absolute, { signal: request.signal })
      if (createHash('sha256').update(bytes).digest('hex') !== asset.digest) return fail(404)
      const thumbnail = query.get('thumb') === '1'
      const output = thumbnail ? await sharp(bytes).rotate().resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 75 }).toBuffer() : bytes
      request.signal.throwIfAborted()
      const type = thumbnail ? 'image/webp' : /\.png$/iu.test(file) ? 'image/png' : 'image/jpeg'
      return new Response(request.method === 'HEAD' ? null : output, { headers: { ...headers, 'content-type': type } })
    } catch {
      request.signal.throwIfAborted()
      // Filesystem errors may disclose configured Host paths.
      return fail(404)
    }
  }
}
