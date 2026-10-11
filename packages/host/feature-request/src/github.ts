/**
 * GitHub issue creation for one feature request.
 * github.com only. Callers pass `fetch` so tests never touch the network.
 * The returned value carries an issue number for the operator log and never a URL.
 */

import { insertScreenshot, type ScreenshotMediaType } from './text.ts'

/** One screenshot already checked against its magic bytes. */
export interface GitHubScreenshot {
  /** Raw image bytes. */
  readonly bytes: Uint8Array
  /** Media type confirmed by the magic bytes. */
  readonly mediaType: ScreenshotMediaType
}

/** Fields the route sends to GitHub after its own checks. */
export interface GitHubFileRequest {
  /** `owner/repo`. */
  readonly repository: string
  /** Token from the environment. Never copied into the result. */
  readonly token: string
  /** One-line title. */
  readonly title: string
  /** Issue body. A screenshot URL is inserted ahead of the metadata when upload succeeds. */
  readonly body: string
  /** Label name. Created once when the repository does not have it yet. */
  readonly label: string
  /** Optional screenshot. Upload failure does not create the issue. */
  readonly screenshot?: GitHubScreenshot
}

/** Why a filing did not produce an issue. */
export type GitHubFailure = 'unauthorized' | 'forbidden' | 'rejected' | 'unreachable' | 'screenshot'

/** Filing outcome. Success exposes only the issue number. */
export type GitHubFileResult =
  | { readonly ok: true; readonly number: number }
  | { readonly ok: false; readonly code: GitHubFailure }

const API = 'https://api.github.com'
const UPLOAD = 'https://uploads.github.com/user-attachments/assets'
const FILE_NAME: Record<ScreenshotMediaType, string> = {
  'image/png': 'screenshot.png',
  'image/jpeg': 'screenshot.jpg',
  'image/webp': 'screenshot.webp',
}

interface GitHubResponse {
  readonly status: number
  readonly json: unknown
}

/**
 * Create one issue, uploading a screenshot first when the request has one.
 * A 422 that names the `labels` field creates the label and retries the issue once.
 * @param request - checked issue fields and the token.
 * @param fetchImpl - HTTP implementation. Production passes the global fetch.
 * @returns the issue number, or a failure code. The token and the issue URL stay out of the result.
 */
export async function fileGitHubIssue(request: GitHubFileRequest, fetchImpl: typeof fetch): Promise<GitHubFileResult> {
  const slash = request.repository.indexOf('/')
  const owner = request.repository.slice(0, slash)
  const repo = request.repository.slice(slash + 1)
  const issueUrl = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`
  let body = request.body
  if (request.screenshot !== undefined) {
    const prepared = await attachScreenshot(request, fetchImpl, owner, repo, body)
    if (prepared.ok === false) return prepared
    body = prepared.body
  }
  const first = await createIssue(fetchImpl, request.token, issueUrl, request.title, body, request.label)
  if (first !== 'label') return first
  const created = await call(
    fetchImpl, request.token, `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/labels`, 'POST',
    JSON.stringify({ name: request.label, color: '1D4ED8', description: '从产品提交的需求' }),
    'application/json',
  )
  if (created === 'unreachable') return { ok: false, code: 'unreachable' }
  if (!succeeded(created.status) && created.status !== 422) return { ok: false, code: mapStatus(created.status) }
  const second = await createIssue(fetchImpl, request.token, issueUrl, request.title, body, request.label)
  if (second === 'label') return { ok: false, code: 'rejected' }
  return second
}

async function attachScreenshot(
  request: GitHubFileRequest & { readonly screenshot: GitHubScreenshot },
  fetchImpl: typeof fetch,
  owner: string,
  repo: string,
  body: string,
): Promise<{ readonly ok: true; readonly body: string } | { readonly ok: false; readonly code: GitHubFailure }> {
  const repoInfo = await call(fetchImpl, request.token, `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, 'GET')
  if (repoInfo === 'unreachable') return { ok: false, code: 'unreachable' }
  if (!succeeded(repoInfo.status)) return { ok: false, code: mapStatus(repoInfo.status) }
  const repositoryId = readRepoId(repoInfo.json)
  if (repositoryId === undefined) return { ok: false, code: 'screenshot' }
  const upload = new URL(UPLOAD)
  upload.searchParams.set('name', FILE_NAME[request.screenshot.mediaType])
  upload.searchParams.set('content_type', request.screenshot.mediaType)
  upload.searchParams.set('repository_id', String(repositoryId))
  const uploaded = await call(
    fetchImpl, request.token, upload.toString(), 'POST', request.screenshot.bytes, 'application/octet-stream',
  )
  if (uploaded === 'unreachable') return { ok: false, code: 'unreachable' }
  const url = succeeded(uploaded.status) ? readHttpsUrl(uploaded.json) : undefined
  if (url === undefined) return { ok: false, code: 'screenshot' }
  return { ok: true, body: insertScreenshot(body, url) }
}

async function createIssue(
  fetchImpl: typeof fetch,
  token: string,
  url: string,
  title: string,
  body: string,
  label: string,
): Promise<GitHubFileResult | 'label'> {
  const response = await call(
    fetchImpl, token, url, 'POST',
    JSON.stringify({ title, body, labels: [label] }),
    'application/json',
  )
  if (response === 'unreachable') return { ok: false, code: 'unreachable' }
  if (succeeded(response.status)) {
    const number = readIssueNumber(response.json)
    if (number === undefined) return { ok: false, code: 'rejected' }
    return { ok: true, number }
  }
  if (response.status === 422 && labelFieldRejected(response.json)) return 'label'
  return { ok: false, code: mapStatus(response.status) }
}

async function call(
  fetchImpl: typeof fetch,
  token: string,
  url: string,
  method: 'GET' | 'POST',
  body?: Uint8Array | string,
  contentType?: string,
): Promise<GitHubResponse | 'unreachable'> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'user-agent': 'deepseek-harness',
    'x-github-api-version': '2022-11-28',
  }
  if (contentType !== undefined) headers['content-type'] = contentType
  try {
    const response = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(20_000) })
    const text = await response.text()
    if (text === '') return { status: response.status, json: undefined }
    try {
      return { status: response.status, json: JSON.parse(text) }
    } catch (parseError) {
      // A non-JSON payload has no fields; the HTTP status still decides the outcome.
      /* v8 ignore next -- JSON.parse rejects with SyntaxError */
      if (!(parseError instanceof Error)) return { status: response.status, json: undefined }
      return { status: response.status, json: undefined }
    }
  } catch (transportError) {
    // Transport and timeout failures share one outcome. The message can echo the request URL.
    /* v8 ignore next -- fetch rejects with Error */
    if (!(transportError instanceof Error)) return 'unreachable'
    return 'unreachable'
  }
}

function succeeded(status: number): boolean {
  return status >= 200 && status < 300
}

function mapStatus(status: number): GitHubFailure {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'rejected'
  if (status >= 500) return 'unreachable'
  return 'rejected'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function labelFieldRejected(payload: unknown): boolean {
  if (!isRecord(payload) || !Array.isArray(payload.errors)) return false
  return payload.errors.some(error => isRecord(error) && error.field === 'labels')
}

function readRepoId(payload: unknown): number | undefined {
  if (!isRecord(payload) || typeof payload.id !== 'number' || !Number.isSafeInteger(payload.id) || payload.id <= 0) return undefined
  return payload.id
}

function readHttpsUrl(payload: unknown): string | undefined {
  if (!isRecord(payload) || typeof payload.url !== 'string' || !payload.url.startsWith('https://')) return undefined
  return payload.url
}

function readIssueNumber(payload: unknown): number | undefined {
  if (!isRecord(payload) || typeof payload.number !== 'number' || !Number.isSafeInteger(payload.number) || payload.number <= 0) {
    return undefined
  }
  return payload.number
}
