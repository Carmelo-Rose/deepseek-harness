/**
 * Markdown-facing contract: re-exports markdown highlighting, viewport hooks,
 * and the MarkdownText component for top-level primitives and sibling domains.
 */
export * from '../markdown/MarkdownText.tsx'
export { default as markdownCss } from '../markdown/MarkdownText.module.css'
export * from '../markdown/highlight.ts'
export * from '../markdown/useViewportHighlighting.ts'
