/**
 * Shared HTTP plumbing for the luopan-report routes: JSON replies, bounded
 * body reads, and the status-carrying refusal type.
 * @module @deepseek-ai/dsh-experimental-luopan-report/http-util
 */

import type { ServerResponse } from 'node:http'

/** A refusal with a wire status; anything else is an internal failure. */
export class DeliveryError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'DeliveryError'
  }
}

/**
 * Write one JSON reply with no-store caching.
 * @param res - response target for the reply.
 * @param status - HTTP status to set on the reply.
 * @param payload - JSON-serializable body.
 */
export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.byteLength),
  })
  res.end(body)
}

/**
 * Parse a JSON object body at the wire; undefined for anything else.
 * @param text - raw body text to parse.
 * @returns the parsed object, or undefined when parse fails or the value is not an object.
 */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  return parsed as Record<string, unknown>
}
