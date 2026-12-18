/** Open a newly exported invoice workbook in the current Session's right sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/client'
import { fileAddressFor, isAbsoluteWorkspacePath, parseFileAddress, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'

const WORKBOOK_NAME = /^发票跟踪-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.xlsx$/i

/** Accept only generated workbooks inside the Session workspace. */
function workspaceWorkbook(path: string, cwd: string | undefined): boolean {
  if (!cwd || !isAbsoluteWorkspacePath(cwd) || !isAbsoluteWorkspacePath(path)) return false
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  const target = path.replace(/\\/g, '/')
  const windows = /^[a-z]:\//i.test(root) || root.startsWith('//')
  const prefix = root === '' ? '/' : root + '/'
  const comparable = (value: string): string => windows ? value.toLowerCase() : value
  if (!comparable(target).startsWith(comparable(prefix))) return false
  const segments = target.slice(prefix.length).split('/')
  if (segments.some(segment => !segment || segment === '.' || segment === '..'
    || /[\u0000-\u001f\u007f:]/u.test(segment) || /[. ]$/u.test(segment))) return false
  return WORKBOOK_NAME.test(segments.at(-1) ?? '')
}

/** Read the workbook path from a successful native or PTC result. */
function workbookPath(event: SessionEvent): string | undefined {
  let meta
  if (event.type === 'tool/result') {
    if (event.data.message.isError || event.data.error !== undefined) return undefined
    meta = event.data.meta
  } else if (event.type === 'tool/ptc-dispatch') {
    if (event.data.isError || !['invoice_uploads', 'invoice_confirm_batch', 'invoice_export'].includes(event.data.name)) return undefined
    meta = event.data.meta
  } else return undefined
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)
    || meta.kind !== 'invoice-workbook' || typeof meta.path !== 'string') return undefined
  return meta.path
}

/**
 * Open an invoice workbook on a live result, replacing the previous invoice preview.
 * @param ctx - Client services for the current Session.
 * @param binding - Session receiving the live event.
 * @param event - Newly appended durable event.
 */
export function openInvoiceWorkbook(ctx: Context, binding: SessionBinding, event: SessionEvent): void {
  const path = workbookPath(event)
  if (path === undefined || ctx.sidebarRight.mounted.getSnapshot() !== binding.sessionId) return
  const cwd = sessionDirectory(ctx.sessions, binding.sessionId)
  if (!workspaceWorkbook(path, cwd) || !ctx.get('sidebarRightTabs')?.get('text')) return

  const address = fileAddressFor(binding.sessionId, cwd, path)
  const previous = ctx.sidebarRight.tabsIn(binding.sessionId).find((tab) => {
    if (tab.kind !== 'text') return false
    const file = parseFileAddress(tab.contentId)
    return file?.scope === 'session' && file.sessionId === binding.sessionId
      && workspaceWorkbook(resolveWorkspacePath(cwd, file.path), cwd)
  })
  ctx.sidebarRight.openResource(address, previous === undefined ? { destination: 'sidebar' } : { replaceTab: previous.id })
}
