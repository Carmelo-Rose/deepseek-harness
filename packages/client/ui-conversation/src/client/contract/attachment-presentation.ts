/**
 * Attachment-presentation facing: re-exports the input domain's registry so
 * top-level files and sibling domains depend on contract/ instead of input/.
 */
export type {
  AttachmentPresentationRegistry, ComposerAttachmentKind, ComposerAttachmentPresentation,
} from '../input/attachment-presentation.ts'
export { ComposerAttachmentPresentationRegistry, DEFAULT_ATTACHMENT_PRESENTATION } from '../input/attachment-presentation.ts'
