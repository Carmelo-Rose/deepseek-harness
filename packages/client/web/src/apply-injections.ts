/**
 * Page-side interpreter for the structured index injection table. The served
 * form renders the same rows into index.html text; a static worker page has
 * no served HTML, so it executes the table directly. Rows execute strictly in
 * table order, so a global row lands before the scripts that read it.
 * `body` rows sit at the start of the body and `body-end` rows sit at the end,
 * matching `renderIndexInjections`.
 */
import type { IndexInjection, IndexInjectionPlacement } from '@deepseek-ai/dsh-host-webserver/types'

function assertNever(row: never): never {
  throw new Error(`web boot: unknown index injection row ${JSON.stringify(row)}`)
}

/**
 * Insert one node at the placement the served document uses.
 * @param node - Element or fragment to insert.
 * @param placement - Head, body start, or body end.
 * @param bodyStart - Child that was first when interpretation began; body rows stay ahead of it.
 */
function insertAt(
  node: Node,
  placement: IndexInjectionPlacement,
  bodyStart: ChildNode | null,
): void {
  switch (placement) {
    case 'head':
      document.head.append(node)
      return
    case 'body':
      document.body.insertBefore(node, bodyStart)
      return
    case 'body-end':
      document.body.append(node)
      return
    default:
      assertNever(placement)
  }
}

/**
 * Execute every row in table order.
 * @param rows - Injection table from the boot payload.
 * @param loadScript - Executes one script-src row through the page owner's asset transport.
 * The second argument is the row placement so the transport can keep body-end scripts after the loading marker.
 */
export async function applyIndexInjections(
  rows: readonly IndexInjection[],
  loadScript: (src: string, placement: IndexInjectionPlacement) => Promise<void>,
): Promise<void> {
  const bodyStart = document.body.firstChild
  for (const row of rows) {
    switch (row.kind) {
      case 'global':
        (globalThis as Record<string, unknown>)[row.name] = row.value
        break
      case 'script': {
        const el = document.createElement('script')
        el.textContent = row.text
        insertAt(el, row.placement, bodyStart)
        break
      }
      case 'script-src':
        await loadScript(row.src, row.placement)
        break
      case 'script-preload':
        // Some transports cannot preload without executing; loadScript owns the actual request.
        break
      case 'style': {
        const el = document.createElement('style')
        el.textContent = row.text
        document.head.append(el)
        break
      }
      case 'html': {
        const template = document.createElement('template')
        template.innerHTML = row.html
        insertAt(template.content, row.placement, bodyStart)
        break
      }
      default:
        assertNever(row)
    }
  }
}
