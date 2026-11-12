/** Composer-editor facing: re-exports the input domain's editor surface so sibling domains depend on contract/ instead of input/. */
export type { DraftEditorProps } from '../input/editor/DraftEditor.tsx'
export { DraftEditor } from '../input/editor/DraftEditor.tsx'
export {
  focusDraftEditor, installDraftFilePicker, installDraftKeyboardDismissal, installDraftKeymap, installDraftWheel,
  keepDraftFocus, revealDraftSelection,
} from '../input/editor/view-binding.ts'
