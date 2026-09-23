/**
 * Tab-lifetime facing: re-exports the document domain's retained-tab tracker
 * so sibling domains depend on contract/ instead of document/.
 */
export { retainDocumentTabs } from '../document/tab-lifetime.ts'
