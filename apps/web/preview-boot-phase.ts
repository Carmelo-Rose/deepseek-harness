/**
 * The worker preview paints the shared homepage before its host is ready.
 * @module @deepseek-ai/dsh-web-frontend/preview-boot-phase
 */

/**
 * Mark the inline boot status as preparing on a copy of index.html.
 * @param html - Built index document.
 * @returns The same document with the boot phase set to preparing.
 */
export function previewBootDocument(html: string): string {
  return html.replaceAll('data-dsh-boot-phase="loading"', 'data-dsh-boot-phase="preparing"')
}
