/**
 * File-intake-claim facing: re-exports the input domain's registry so
 * top-level files and sibling domains depend on contract/ instead of input/.
 */
export type { ComposerFileIntakeClaim, FileIntakeClaimRegistry } from '../input/file-intake-claims.ts'
export { ComposerFileIntakeClaimRegistry } from '../input/file-intake-claims.ts'
