/** Tool result text for fallback views that do not import the Tool plugin. */

interface ResultTextContent {
  readonly type: string
  readonly text?: string | undefined
}

interface SettledToolCall {
  readonly callId: string
  readonly kind: string
  readonly content: readonly ResultTextContent[]
  readonly error?: { readonly name: string; readonly code: string } | undefined
}

type ToolCallTextInput = { readonly callId: string; readonly kind?: undefined } | SettledToolCall

/**
 * Flatten a settled result's content blocks into fallback text.
 * @param block - a running call or settled result node.
 * @returns joined result text, an error label for empty failed results, or null when no text exists.
 */
export function toolCallResultText(block: ToolCallTextInput): string | null {
  if (block.kind === undefined) return null
  const parts: string[] = []
  for (const item of block.content) {
    parts.push(item.type === 'text' ? item.text ?? '' : JSON.stringify(item, null, 2))
  }
  if (parts.length === 0 && block.error !== undefined) {
    parts.push(`${block.error.name}: ${block.error.code}`)
  }
  return parts.join('\n') || null
}
