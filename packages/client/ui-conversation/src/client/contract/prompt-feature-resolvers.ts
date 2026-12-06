/**
 * Prompt-feature-resolver facing: re-exports the input domain's registry so
 * top-level files and sibling domains depend on contract/ instead of input/.
 */
export type {
  PromptToolFeatureResolveInput, PromptToolFeatureResolver, PromptToolFeatureResolverRegistry,
} from '../input/prompt-feature-resolvers.ts'
export { ComposerPromptToolFeatureResolverRegistry } from '../input/prompt-feature-resolvers.ts'
