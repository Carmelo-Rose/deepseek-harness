/** Escape text for placement inside an HTML element. */
function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Replace the default title while preserving literal replacement characters in the configured title.
 * @param html - Source index document.
 * @param title - Configured title text before HTML escaping.
 * @param defaultTitle - Title marker used by the source document.
 * @returns The document with its first default title replaced.
 */
export function transformClientTitle(html: string, title: string, defaultTitle: string): string {
  const escapedTitle = escapeHtmlText(title)
  return html.replace(`<title>${defaultTitle}</title>`, () => `<title>${escapedTitle}</title>`)
}
