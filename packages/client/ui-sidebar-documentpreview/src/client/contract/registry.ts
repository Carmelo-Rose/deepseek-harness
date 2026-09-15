/**
 * Document-registry facing: re-exports the document domain's renderer registry
 * so sibling domains and the preview owner depend on contract/ instead of
 * document/.
 */
export type { DocumentLoadMode, DocumentPreviewDefinition } from '../document/registry.ts'
export { DocumentPreviewRegistry, binaryDocumentPath, matchingDocumentPreviews } from '../document/registry.ts'
