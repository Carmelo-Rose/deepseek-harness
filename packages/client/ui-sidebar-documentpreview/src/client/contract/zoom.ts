/**
 * Zoom facing: re-exports the zoom domain's store so sibling domains depend on
 * contract/ instead of zoom/.
 */
export type { ZoomInjected, ZoomState, ZoomStore } from '../zoom/store.ts'
export { DEFAULT_ZOOM, createZoomStore } from '../zoom/store.ts'
