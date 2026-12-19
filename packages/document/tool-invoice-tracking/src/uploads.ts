/** Project only the latest human upload batch. Tool arguments never supply paths. */
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { FinanceError } from './book.ts'
import { access, loadOriginal, original, saveOriginal, type FinanceScope, type Original } from './store.ts'

const ref = z.object({
  attachmentId: z.string().transform(AttachmentId), bytes: z.number().int().positive(),
  name: z.string().optional(), width: z.number().optional(), height: z.number().optional(),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']).optional(),
})
const state = z.object({ inherited: z.number(), files: z.array(ref) })
type Upload = z.output<typeof ref>
type Uploads = z.output<typeof state>

/** Retain references only. Uploaded bytes stay with the attachment provider until registration. */
export const uploads: ProjectionDefinition<'invoiceUploads', Uploads> = {
  key: 'invoiceUploads', stateVersion: 1, stateSchema: state,
  init: (_, inherited) => ({ inherited, files: [] }),
  apply(previous, event) {
    if (event.seq < previous.inherited || event.type !== 'user/message' || event.data.source.kind !== 'user') return previous
    const files: Upload[] = []
    for (const block of event.data.content) {
      if (block.type === 'file' || block.type === 'image') files.push(block.attachment)
    }
    return files.length ? { ...previous, files } : previous
  },
}

/** Read a single attachment by its position in the actual user message.
 * @param ctx - Current preset.
 * @param files - Projected human uploads.
 * @param position - One-based index in this batch.
 * @param signal - Tool cancellation.
 * @returns Content-addressed bytes.
 */
export async function readUpload(ctx: Context, files: Upload[], position: number, signal: AbortSignal): Promise<Original> {
  const item = files[position - 1]
  const provider = ctx.get('attachments')
  if (!provider || !item || !Number.isInteger(position)) throw new FinanceError('请提供最近一批上传附件的正确序号。')
  if (item.bytes > 32 * 1024 * 1024) throw new FinanceError('单份原件不能超过 32 MB。')
  const { attachmentId, bytes, name, mediaType, width, height } = item
  if (mediaType && width && height) {
    const image = await provider.readImage({ attachmentId, bytes, width, height, mediaType }, signal)
    return original(image.data)
  }
  if (!name) throw new FinanceError('附件名称缺失。')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of provider.readFileStream({ attachmentId, bytes, name }, signal)) {
    size += chunk.byteLength
    if (size > bytes) throw new FinanceError('原件大小不符。')
    chunks.push(chunk)
  }
  if (size !== bytes) throw new FinanceError('原件不完整。')
  return original(Buffer.concat(chunks))
}

/** Write only new, unpredictable filenames to the validated workspace.
 * @param directory - Checked local workspace.
 * @param data - Export or archived bytes.
 * @param extension - Internal file type.
 * @param signal - Tool cancellation.
 * @returns Linkable host path.
 */
export async function deliver(directory: string, data: Uint8Array, extension: string, signal: AbortSignal): Promise<string> {
  const path = join(directory, (extension === 'xlsx' ? '发票跟踪-' : '财务原件-') + randomUUID() + '.' + extension)
  await writeFile(path, data, { flag: 'wx', mode: 0o600, signal })
  return path
}

/** Keep the screenshot independently retryable even when Chrome fails.
 * @param scope - Gateway role.
 * @param source - Verified screenshot.
 * @param directory - Export directory for Office rendering.
 * @param exec - Calling tool.
 * @returns Archive references and workspace PDF or pending disposition.
 */
export async function retrieve(scope: FinanceScope, source: Original, directory: string, exec: ToolExecution): Promise<
  | { source: string; status: string; retry: string; path?: never }
  | { source: string; status: string; path: string; retry?: never }
> {
  if (source.ext === 'pdf') throw new FinanceError('请提供取票二维码图片。')
  const cached = await access(scope, (db) => {
    saveOriginal(db, source)
    db.prepare('INSERT OR IGNORE INTO downloads VALUES (?,NULL,?,?)').run(source.id, scope.actor, new Date().toISOString())
    const id = db.prepare('SELECT pdf FROM downloads WHERE source=?').get(source.id)?.pdf
    return typeof id === 'string' ? loadOriginal(db, id) : undefined
  })
  let pdf = cached
  if (!pdf) {
    try {
      const { downloadInvoice } = await import('./qr.ts')
      pdf = original(await downloadInvoice(source.data, exec.signal))
      if (pdf.ext !== 'pdf') throw new FinanceError('下载结果不是 PDF。')
    } catch {
      exec.signal.throwIfAborted()
      return { source: source.id, status: '待取原件', retry: '稍后按 source 重试或补传 PDF。' }
    }
    const downloaded = pdf
    pdf = await access(scope, (db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const task = db.prepare('SELECT pdf FROM downloads WHERE source=?').get(source.id)
        if (!task) throw new FinanceError('其他成员已处理该截图，请刷新台账。')
        const prior = task.pdf
        const chosen = typeof prior === 'string' ? loadOriginal(db, prior) : downloaded
        saveOriginal(db, chosen)
        db.prepare('UPDATE downloads SET pdf=?,actor=?,updated=? WHERE source=?')
          .run(chosen.id, scope.actor, new Date().toISOString(), source.id)
        db.exec('COMMIT')
        return chosen
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
  return { source: source.id, status: '待识别登记', path: await deliver(directory, pdf.data, 'pdf', exec.signal) }
}
