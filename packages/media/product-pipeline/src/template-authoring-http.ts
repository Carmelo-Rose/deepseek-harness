/** Browser upload and internal-review endpoints for private product-template drafts. */
import { readTemplateWorkbook, TemplateAuthoringError, type TemplateAuthoringStore,
  type TemplateReviewerChecks } from './template-authoring.ts'
import { ZodError } from 'zod'

/** Same-origin endpoint for draft assets and reviewer actions. */
export const PRODUCT_TEMPLATE_ASSET_PATH = '/api/product-pipeline/template-asset'
async function bodyWithinLimit(request: Request, maxAssetBytes: number): Promise<Buffer> {
  const reader = request.body?.getReader()
  if (reader === undefined) throw new TemplateAuthoringError('product-pipeline: request has no body')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > maxAssetBytes) throw new TemplateAuthoringError(`product-pipeline: template upload exceeds ${maxAssetBytes} bytes`, 413)
      chunks.push(next.value)
    }
  } finally { reader.releaseLock() }
  return Buffer.concat(chunks)
}

/** Route one draft asset upload/read or a reviewer decision.
 * @param store - private draft and publication owner.
 * @param request - same-origin asset or review HTTP request.
 * @param maxAssetBytes - deployment upload ceiling.
 * @returns an asset or JSON decision without Host paths.
 */
export async function handleTemplateAuthoringHttp(store: TemplateAuthoringStore, request: Request,
  maxAssetBytes: number): Promise<Response> {
  try {
    const url = new URL(request.url)
    const id = url.searchParams.get('id') ?? ''
    const action = url.searchParams.get('action') ?? ''
    if (request.method === 'GET') {
      const name = url.searchParams.get('name') ?? ''
      const bytes = await store.asset(id, name)
      const mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.jpg') ? 'image/jpeg'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': mime, 'cache-control': 'private, no-store' } })
    }
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 })
    if (action === 'prefill') return Response.json(await readTemplateWorkbook(await bodyWithinLimit(request, maxAssetBytes)))
    const reviewerToken = request.headers.get('x-product-template-reviewer') ?? ''
    if (action === 'upload') {
      const kind = url.searchParams.get('kind')
      const slot = url.searchParams.get('slot') ?? undefined
      const bytes = await bodyWithinLimit(request, maxAssetBytes)
      const draft = kind === 'mask' ? await store.saveMask(id, slot ?? '', bytes, reviewerToken)
        : kind === 'source' || kind === 'sample' || kind === 'workbook'
          ? await store.saveAsset(id, kind, bytes, slot) : null
      if (draft === null) throw new TemplateAuthoringError('product-pipeline: unknown template asset kind')
      return Response.json(draft)
    }
    const payload: unknown = JSON.parse((await bodyWithinLimit(request, maxAssetBytes)).toString('utf8'))
    if (payload === null || typeof payload !== 'object') throw new TemplateAuthoringError('product-pipeline: invalid review request')
    const data = payload as Record<string, unknown>
    if (action === 'review') {
      if (typeof data.slot !== 'string' || typeof data.passed !== 'boolean' || typeof data.note !== 'string') {
        throw new TemplateAuthoringError('product-pipeline: invalid review fields')
      }
      return Response.json(await store.review(id, data.slot, data.passed, data.note,
        data.checks as TemplateReviewerChecks, reviewerToken))
    }
    if (action === 'publish') return Response.json(await store.publish(id, reviewerToken))
    if (action === 'rollback') {
      if (typeof data.workflowId !== 'string') throw new TemplateAuthoringError('product-pipeline: invalid rollback id')
      await store.rollback(data.workflowId, reviewerToken)
      return Response.json({ ok: true })
    }
    throw new TemplateAuthoringError('product-pipeline: unknown template action')
  } catch (error: unknown) {
    const message = error instanceof TemplateAuthoringError ? error.message
      : error instanceof ZodError ? `product-pipeline: invalid template field ${error.issues[0]?.path.join('.') ?? ''}`
        : 'product-pipeline: template operation failed on the Host'
    return Response.json({ error: message }, { status: error instanceof TemplateAuthoringError
      ? error.status : error instanceof ZodError ? 400 : 500 })
  }
}
