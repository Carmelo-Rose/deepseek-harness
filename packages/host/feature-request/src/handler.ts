/**
 * HTTP handler for `GET/POST /api/feature-request`.
 * The connection fence runs before any other work. GitHub failures use 502,
 * never 401, so a bad token is not mistaken for a logged-out browser.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import type { Volatile } from '@deepseek-ai/cordis'
import { fileGitHubIssue, type GitHubFailure } from './github.ts'
import {
  SCREENSHOT_LIMIT, decodeScreenshot, renderIssueBody, sanitizeDescription, sanitizeName, sanitizePage, sanitizeTitle,
} from './text.ts'

/** Route path. The browser package posts to the same path without a leading slash. */
export const FEATURE_REQUEST_PATH = '/api/feature-request'

/** Failure codes the browser maps to a short notice. */
export type FeatureRequestCode = GitHubFailure | 'unavailable' | 'invalid'

/** Plugin configuration the handler reads. `tokenEnv` names the variable; it is not the token. */
export interface FeatureRequestSettings {
  /** When false, GET reports the entry hidden and POST refuses. */
  readonly enabled: boolean
  /** `owner/repo` that receives the issue. */
  readonly repository: string
  /** Environment variable name. */
  readonly tokenEnv: Volatile<string>
  /** GitHub label applied to each issue. */
  readonly label: string
}

/** Trust fence consumed here. The connection package owns the full service. */
export interface FeatureRequestConnection {
  /**
   * Apply the Host/Origin fence and browser authentication.
   * @param request - request headers.
   * @returns 401 or 403 when the route must stop, otherwise undefined.
   */
  requestRejection(request: { readonly headers: IncomingMessage['headers'] }): 401 | 403 | undefined
}

/** Clock, token, and HTTP seams. Tests replace them; apply wires the process. */
export interface FeatureRequestDependencies {
  /** Validated plugin configuration. */
  readonly config: FeatureRequestSettings
  /** Connection trust fence. */
  readonly connection: FeatureRequestConnection
  /**
   * Read one environment variable.
   * @param name - variable name from config.
   * @returns the raw value, or undefined when it is missing or whitespace.
   */
  readonly readToken: (name: string) => string | undefined
  /** HTTP implementation used for GitHub. */
  readonly fetch: typeof fetch
  /**
   * Server clock for the issue body.
   * @returns the current time.
   */
  readonly now: () => Date
  /**
   * Operator log. The line never includes the token or the issue URL.
   * @param line - one short outcome.
   */
  readonly log: (line: string) => void
  /** JSON body ceiling in bytes. */
  readonly maxBodyBytes: number
}

/**
 * Read a token from an environment. Whitespace-only is unconfigured. A real token is not trimmed.
 * @param name - variable name.
 * @param env - environment to read. Production passes `process.env`.
 * @returns the raw value, or undefined when it is missing or whitespace.
 */
export function readProcessToken(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const value = env[name]
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return value
}

/**
 * Build the route handler.
 * @param deps - configuration and replaceable seams.
 * @returns the exact-route handler.
 */
export function createFeatureRequestHandler(deps: FeatureRequestDependencies): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const token = (): string | undefined => deps.readToken(deps.config.tokenEnv.get())
  const available = (): boolean => deps.config.enabled && token() !== undefined
  return async (req, res) => {
    const rejection = deps.connection.requestRejection(req)
    if (rejection !== undefined) {
      res.statusCode = rejection
      res.end()
      return
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { available: available() })
      return
    }
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, POST')
      res.end()
      return
    }
    if (!available()) {
      sendJson(res, 404, { ok: false, code: 'unavailable' })
      return
    }
    const secret = token()
    if (secret === undefined) {
      sendJson(res, 404, { ok: false, code: 'unavailable' })
      return
    }
    if (!jsonMedia(req.headers['content-type'])) {
      sendJson(res, 400, { ok: false, code: 'invalid' })
      return
    }
    const text = await readBoundedBody(req, deps.maxBodyBytes)
    if (text === null) {
      sendJson(res, 400, { ok: false, code: 'invalid' })
      return
    }
    const parsed = parseBody(text)
    if (parsed === undefined) {
      sendJson(res, 400, { ok: false, code: 'invalid' })
      return
    }
    const title = sanitizeTitle(parsed.title)
    const description = sanitizeDescription(parsed.description)
    if (title === undefined || description === undefined) {
      sendJson(res, 400, { ok: false, code: 'invalid' })
      return
    }
    const screenshot = parsed.screenshot === undefined
      ? undefined
      : decodeScreenshot(parsed.screenshot.mediaType, parsed.screenshot.data, SCREENSHOT_LIMIT)
    if (parsed.screenshot !== undefined && screenshot === undefined) {
      sendJson(res, 400, { ok: false, code: 'screenshot' })
      return
    }
    const result = await fileGitHubIssue({
      repository: deps.config.repository,
      token: secret,
      title,
      body: renderIssueBody({
        description,
        submitterName: sanitizeName(parsed.submitterName),
        submitterDisplayName: sanitizeName(parsed.submitterDisplayName),
        submittedAt: deps.now().toISOString(),
        page: sanitizePage(parsed.page),
      }),
      label: deps.config.label,
      ...(screenshot === undefined ? {} : { screenshot }),
    }, deps.fetch)
    if (result.ok) {
      deps.log(`feature-request: filed #${result.number}`)
      sendJson(res, 200, { ok: true })
      return
    }
    deps.log(`feature-request: ${result.code}`)
    sendJson(res, statusFor(result.code), { ok: false, code: result.code })
  }
}

/** Checked POST fields. Screenshot is absent when the client did not send one. */
interface ParsedRequest {
  readonly title: string
  readonly description: string
  readonly page: string
  readonly submitterName: string
  readonly submitterDisplayName: string
  readonly screenshot?: { readonly mediaType: string; readonly data: string }
}

function sendJson(res: ServerResponse, status: number, payload: { readonly available: boolean } | { readonly ok: true } | { readonly ok: false; readonly code: FeatureRequestCode }): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function statusFor(code: GitHubFailure): number {
  if (code === 'screenshot') return 400
  return 502
}

function jsonMedia(header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header[0] : header
  if (value === undefined) return false
  return value.split(';', 1)[0]?.trim().toLowerCase() === 'application/json'
}

function parseBody(text: string): ParsedRequest | undefined {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch (parseError) {
    // A non-JSON body is the invalid case. The parser error stays off the response.
    /* v8 ignore next -- JSON.parse rejects with SyntaxError */
    if (!(parseError instanceof Error)) return undefined
    return undefined
  }
  if (!isRecord(body)) return undefined
  const title = readString(body, 'title')
  const description = readString(body, 'description')
  if (title === undefined || description === undefined) return undefined
  const screenshot = readScreenshot(body.screenshot)
  if (screenshot === 'invalid') return undefined
  return {
    title,
    description,
    page: readString(body, 'page') ?? '',
    submitterName: readString(body, 'submitterName') ?? '',
    submitterDisplayName: readString(body, 'submitterDisplayName') ?? '',
    ...(screenshot === 'absent' ? {} : { screenshot }),
  }
}

function readScreenshot(value: unknown): { readonly mediaType: string; readonly data: string } | 'absent' | 'invalid' {
  if (value === undefined) return 'absent'
  if (!isRecord(value) || typeof value.mediaType !== 'string' || typeof value.data !== 'string') return 'invalid'
  return { mediaType: value.mediaType, data: value.data }
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === 'string' ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
