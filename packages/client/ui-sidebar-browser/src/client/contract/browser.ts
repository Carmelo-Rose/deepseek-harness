/**
 * Browser facing: re-exports the browser domain's navigation, persistence,
 * controller and store API so the view and electron domains and the page owner
 * depend on contract/ instead of browser/.
 */
export type { BrowserInjected } from '../browser/BrowserController.ts'
export type { BrowserFrame, BrowserFrameState, BrowserLoadError } from '../browser/BrowserFrame.ts'
export { emptyBrowserFrame } from '../browser/BrowserFrame.ts'
export type { BrowserPage, BrowserPageOptions } from '../browser/BrowserPage.ts'
export { browserAddressCheckpoint, currentBrowserTarget } from '../browser/BrowserPersistence.ts'
export { IframeImpl } from '../browser/IframeImpl.ts'
export type { BrowserStore } from '../browser/store.ts'
export type { BrowserTarget } from '../browser/url.ts'
export { parseBrowserAddress } from '../browser/url.ts'
