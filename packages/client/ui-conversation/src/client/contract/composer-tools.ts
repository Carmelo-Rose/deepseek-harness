/**
 * Composer-tool facing: re-exports the composer domain's focus, placeholder,
 * and roster so top-level files and sibling domains depend on contract/
 * instead of composer/.
 */
export type { ComposerToolFocus, ComposerToolFocusOptions } from '../composer/tool-focus.ts'
export { ComposerToolFocusRegistry } from '../composer/tool-focus.ts'
export type { ComposerToolPlaceholder } from '../composer/tool-placeholder.ts'
export { ComposerToolPlaceholderRegistry } from '../composer/tool-placeholder.ts'
export type { ComposerTool } from '../composer/tool-roster.ts'
export { composerToolRoster } from '../composer/tool-roster.ts'
