/**
 * Zoom facing: re-exports the zoom domain's store, viewport, preference types,
 * and locale copy so sibling domains depend on contract/ instead of zoom/.
 */
export type { ZoomLabels, ZoomPreference } from '../zoom/types.ts'
export type { ZoomInjected, ZoomState, ZoomStore } from '../zoom/store.ts'
export { DEFAULT_ZOOM, createZoomStore } from '../zoom/store.ts'
export type { ZoomViewportProps } from '../zoom/ZoomViewport.tsx'
export { ZoomViewport, zoomSurfaceClass } from '../zoom/ZoomViewport.tsx'
export { zoomDe, zoomEn, zoomEs, zoomFr, zoomJa, zoomPt, zoomRu, zoomZh } from '../zoom/locales.ts'
