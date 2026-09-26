/**
 * View facing: re-exports the view domain's presentation contract and iframe
 * adapter so the browser and electron domains and the page owner depend on
 * contract/ instead of view/.
 */
export type { BrowserPresentation } from '../view/BrowserPresentation.ts'
export { IframePresentation } from '../view/IframePresentation.ts'
