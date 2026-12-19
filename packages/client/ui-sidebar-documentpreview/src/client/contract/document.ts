/**
 * Document-contract facing: re-exports the document domain's slot contract so
 * sibling domains and the preview owner depend on contract/ instead of
 * document/.
 */
export type { DocumentBodyOwner, DocumentContent, DocumentPreviewProps, DocumentScrollNavigation, DocumentTextPage } from '../document/contract.ts'
export { documentTabInfoFactory } from '../document/contract.ts'
