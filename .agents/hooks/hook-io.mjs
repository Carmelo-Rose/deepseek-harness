/**
 * Shared stdin/stdout helpers for Cursor and Claude Code check-gate hooks.
 *
 * Cursor's `beforeShellExecution` uses `permission: allow|deny`; its
 * `beforeSubmitPrompt` uses `continue: true|false` instead. Claude Code
 * PreToolUse uses `hookSpecificOutput.permissionDecision`. Prompt tracking
 * for Claude exits 0 with empty stdout when authorization is applied.
 */

import { readFileSync } from 'node:fs'

/**
 * Parse the hook stdin JSON payload.
 *
 * @returns {Record<string, unknown>} The parsed object, or `{}` when stdin is empty/invalid.
 */
export function readHookInput() {
  try {
    const raw = readFileSync(0, 'utf8').trim()
    if (raw === '') return {}
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? /** @type {Record<string, unknown>} */ (parsed)
      : {}
  } catch {
    // Empty or non-JSON stdin cannot authorize or block; treat as no payload.
    return {}
  }
}

/**
 * Whether this payload looks like Cursor's hook dialect.
 *
 * Both products send `hook_event_name`, so dialect cannot key off its
 * presence. Cursor payloads uniquely carry `cursor_version`.
 *
 * @param {Record<string, unknown>} input The hook stdin object.
 * @returns {boolean} True when the caller should emit Cursor JSON.
 */
export function isCursorDialect(input) {
  return typeof input.cursor_version === 'string'
}

/**
 * Extract the shell command string from Cursor or Claude PreToolUse payloads.
 *
 * @param {Record<string, unknown>} input The hook stdin object.
 * @returns {string} The command to classify, or `''` when absent.
 */
export function extractShellCommand(input) {
  if (typeof input.command === 'string') return input.command
  const toolInput = input.tool_input
  if (typeof toolInput === 'string') return toolInput
  if (typeof toolInput === 'object' && toolInput !== null && !Array.isArray(toolInput)) {
    const command = /** @type {Record<string, unknown>} */ (toolInput).command
    if (typeof command === 'string') return command
  }
  return ''
}

/**
 * Emit an allow decision for the active dialect.
 *
 * @param {'cursor' | 'claude'} [dialect='cursor'] The response dialect.
 * @returns {string} JSON stdout, including a trailing newline for Cursor.
 */
export function allowResponse(dialect = 'cursor') {
  if (dialect === 'claude') {
    return `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
      },
    })}\n`
  }
  return '{"permission":"allow"}\n'
}

/**
 * Emit a deny decision for the active dialect.
 *
 * @param {'cursor' | 'claude'} dialect The response dialect.
 * @param {string} userMessage Human-visible denial text.
 * @param {string} agentMessage Model-visible denial text.
 * @returns {string} JSON stdout with a trailing newline.
 */
export function denyResponse(dialect, userMessage, agentMessage) {
  if (dialect === 'claude') {
    return `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: agentMessage,
      },
      systemMessage: userMessage,
    })}\n`
  }
  return `${JSON.stringify({
    permission: 'deny',
    user_message: userMessage,
    agent_message: agentMessage,
  })}\n`
}

/**
 * Emit an allow decision for Cursor's `beforeSubmitPrompt` hook, which uses
 * `continue: true` rather than the `permission` field of other Cursor hooks.
 *
 * @returns {string} JSON stdout with a trailing newline.
 */
export function continueResponse() {
  return '{"continue":true}\n'
}
