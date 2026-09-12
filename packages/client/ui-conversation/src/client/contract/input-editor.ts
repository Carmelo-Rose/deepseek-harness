/** Composer-editor facing: re-exports the input domain's editor surface so sibling domains depend on contract/ instead of input/. */
export type { ComposerContentEditableProps } from '../input/editor/ComposerContentEditable.tsx'
export { ComposerContentEditable } from '../input/editor/ComposerContentEditable.tsx'
export type { DecoratorPortalsProps } from '../input/editor/DecoratorPortals.tsx'
export { DecoratorPortals } from '../input/editor/DecoratorPortals.tsx'
export type { ComposerKeymapHandlers } from '../input/editor/keymap.ts'
export { registerComposerKeymap } from '../input/editor/keymap.ts'
