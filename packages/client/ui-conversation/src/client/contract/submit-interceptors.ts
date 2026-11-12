/**
 * Submit-interceptor facing: re-exports the input domain's registry so
 * top-level files and sibling domains depend on contract/ instead of input/.
 */
export type {
  ComposerSubmitFocus, ComposerSubmitInterceptor, ComposerSubmitReference, ComposerSubmitRequest, SubmitInterceptorRegistry,
} from '../input/submit-interceptors.ts'
export { ComposerSubmitInterceptorRegistry } from '../input/submit-interceptors.ts'
