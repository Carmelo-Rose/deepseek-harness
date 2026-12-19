/** Authenticated, versioned previews of catalogued template images. */
import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  PREVIEW_DISPLAY_EDGE, PREVIEW_IMMUTABLE_CACHE, PREVIEW_NO_STORE, PREVIEW_REVALIDATE, PREVIEW_THUMB_EDGE,
  displayFitsOriginal, encodePreviewWebp, matchesIfNoneMatch, previewRenditionKey, type PreviewRenditionCache,
} from './preview-cache.ts'

/** Host route for template preview images. */
export const PRODUCT_TEMPLATE_PREVIEW_PATH = '/api/product-pipeline/template-preview'

interface Asset { workflow: string; file: string; digest: string }

const VERIFIED_TEMPLATE_FILES = 128

/** Metadata that identifies one resolved template file version precisely. */
function fileIdentity(absolute: string, info: BigIntStats): string {
  return JSON.stringify([
    absolute, info.dev.toString(), info.ino.toString(), info.mode.toString(), info.uid.toString(), info.gid.toString(),
    info.size.toString(), info.mtimeNs.toString(), info.ctimeNs.toString(), info.birthtimeNs.toString(),
  ])
}

/** Resolve and compare the configured root and asset after asynchronous work. */
async function stableFileIdentity(root: string, source: string, expectedRoot: string, expectedFile: string): Promise<string | undefined> {
  const [directory, absolute] = await Promise.all([realpath(root), realpath(source)])
  if (directory !== expectedRoot || absolute !== expectedFile) return undefined
  const relative = path.relative(directory, absolute)
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined
  const info = await stat(absolute, { bigint: true })
  if (!info.isFile()) return undefined
  return fileIdentity(absolute, info)
}

/** Keeps only preview assets from the latest successfully validated catalog. */
export class TemplatePreviewStore {
  private assets = new Map<string, Asset>()
  private readonly verifiedFiles = new Map<string, string>()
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
   * @param cacheImmutable - whether the browser may keep an immutable copy without revalidation.
   * @param authorize - recheck the configured root after validating the source and before responding.
   * @returns image bytes or a redacted error.
   */
  async respond(request: Request, root: string, cacheImmutable = true, authorize: () => void = () => {}): Promise<Response> {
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
    let bytes: Buffer | undefined
    let identity: string
    const source = path.join(root, asset.workflow, asset.file)
    let directory: string
    let absolute: string
    try {
      directory = await realpath(root)
      absolute = await realpath(source)
      const relative = path.relative(directory, absolute)
      if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return fail(404)
      const info = await stat(absolute, { bigint: true })
      if (!info.isFile()) return fail(404)
      identity = fileIdentity(absolute, info)
    } catch {
      request.signal.throwIfAborted()
      // Filesystem and decode errors may disclose configured Host paths.
      return fail(404)
    }
    let mode: 'thumb' | 'display' | 'file' = 'file'
    if (thumb === '1') mode = 'thumb'
    else if (width !== null) mode = 'display'
    const memoized = this.verifiedFiles.get(identity) === asset.digest
    if (mode === 'file' || !memoized) {
      try {
        bytes = await readFile(absolute, { signal: request.signal })
        request.signal.throwIfAborted()
        const afterRead = await stableFileIdentity(root, source, directory, absolute)
        if (afterRead !== identity || createHash('sha256').update(bytes).digest('hex') !== asset.digest) return fail(404)
        this.rememberVerified(identity, asset.digest)
      } catch {
        request.signal.throwIfAborted()
        // Filesystem and decode errors may disclose configured Host paths.
        return fail(404)
      }
    } else {
      this.rememberVerified(identity, asset.digest)
    }
    authorize()
    request.signal.throwIfAborted()
    if (mode === 'file' && bytes === undefined) return fail(404)
    let body = bytes ?? Buffer.alloc(0)
    let type = /\.png$/iu.test(file) ? 'image/png' : 'image/jpeg'
    if (mode !== 'file') {
      try {
        const key = previewRenditionKey(digest, mode)
        const cached = await this.renditions?.getTemplate(digest, mode)
        if (cached !== undefined) {
          body = cached
          type = 'image/webp'
        } else {
          if (bytes === undefined) {
            bytes = await readFile(absolute, { signal: request.signal })
            request.signal.throwIfAborted()
            if (await stableFileIdentity(root, source, directory, absolute) !== identity
              || createHash('sha256').update(bytes).digest('hex') !== asset.digest) return fail(404)
            this.rememberVerified(identity, asset.digest)
          }
          body = bytes
          if (!(mode === 'display' && await displayFitsOriginal(bytes))) {
            body = await encodePreviewWebp(bytes, mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE,
              mode === 'thumb' ? 75 : 80)
            type = 'image/webp'
            await this.renditions?.put(key, body)
          }
        }
      } catch {
        request.signal.throwIfAborted()
        return fail(404)
      }
    }
    request.signal.throwIfAborted()
    try {
      if (await stableFileIdentity(root, source, directory, absolute) !== identity) return fail(404)
    } catch {
      request.signal.throwIfAborted()
      return fail(404)
    }
    authorize()
    const etag = `"${mode === 'file' ? asset.digest : createHash('sha256').update(body).digest('hex')}"`
    const headers = {
      'cache-control': cacheImmutable ? PREVIEW_IMMUTABLE_CACHE : PREVIEW_REVALIDATE,
      'x-content-type-options': 'nosniff', 'content-type': type, etag,
    }
    if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers })
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(body), { headers })
  }

  private rememberVerified(identity: string, digest: string): void {
    this.verifiedFiles.delete(identity)
    this.verifiedFiles.set(identity, digest)
    while (this.verifiedFiles.size > VERIFIED_TEMPLATE_FILES) {
      const oldest = this.verifiedFiles.keys().next().value
      if (oldest === undefined) return
      this.verifiedFiles.delete(oldest)
    }
  }
}
