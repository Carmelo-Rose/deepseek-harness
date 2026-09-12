/**
 * Plain-text facing: re-exports the text domain's fallback identity and line
 * helpers so the preview owner and sibling domains depend on contract/
 * instead of text/.
 */
export { PLAIN_BODY_ID } from '../text/index.ts'
export type { LoadedPage } from '../text/lines.ts'
export { lastLineLoaded, linesOf, loadedPages, scrollToLine } from '../text/lines.ts'
