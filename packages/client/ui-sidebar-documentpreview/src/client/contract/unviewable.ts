/**
 * Unviewable-binary facing: re-exports the document domain's binary path test
 * so sibling domains and the preview owner depend on contract/ instead of
 * document/.
 */
export { unviewableBinaryPath } from '../document/unviewable.ts'
