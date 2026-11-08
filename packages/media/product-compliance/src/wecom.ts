/** Server-side WeCom self-built app messages. Group webhooks are not used. */
import { z } from 'zod'
import type { ComplianceOverview } from './overview.ts'

/** Official per-member application-message limit, in sends per rolling minute. */
export const WECOM_PER_USER_PER_MINUTE = 30
/** Image, KPI text, and Excel file. Each counts toward the per-member limit. */
export const WECOM_MESSAGES_PER_FORWARD = 3
/** Phase-1 recipient label. The address-book UserID is not this name. */
export const WECOM_DEFAULT_LABEL = '何盈快'
/** Environment variable operations set to 何盈快's UserID. The value is never committed. */
export const WECOM_DEFAULT_USER_ENV = 'PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI'
/** Address-book UserIDs. Display names, including CJK, do not match. */
export const WECOM_USER_ID = /^[A-Za-z0-9_\-@.]{1,64}$/u
const WECOM_ORIGIN = 'https://qyapi.weixin.qq.com'

/** Failures that must be shown to the operator. The message never includes credentials. */
export class WeComSendError extends Error {
  /** Stable failure identity. */
  readonly reason: 'not-configured' | 'missing-userid' | 'display-name' | 'unknown-recipient' | 'already-sent'
    | 'rate-limited' | 'wecom-rejected' | 'in-progress'
  /** WeCom errcode when the API returned one. */
  readonly wecomCode?: number
  /** WeCom errmsg when the API returned one. Credential values are absent. */
  readonly wecomError?: string

  /**
   * @param reason - stable failure identity.
   * @param message - English diagnostic without credential values.
   * @param extra - WeCom errcode and errmsg when WeCom returned them.
   */
  constructor(reason: WeComSendError['reason'], message: string, extra?: { wecomCode?: number; wecomError?: string }) {
    super(message)
    this.name = 'WeComSendError'
    this.reason = reason
    if (extra?.wecomCode !== undefined) this.wecomCode = extra.wecomCode
    if (extra?.wecomError !== undefined) this.wecomError = extra.wecomError
  }
}

/** One configured member. */
export interface WeComRecipient { readonly userId: string; readonly label: string }

/**
 * Add the phase-1 label when the deployment list does not already name it.
 * An empty `userId` stays empty so a real send cannot guess an id.
 * @param configured - recipients from deployment configuration.
 * @param env - process environment. Only `WECOM_DEFAULT_USER_ENV` is read.
 * @returns the configured list plus the default label when it was absent.
 */
export function resolveWecomRecipients(configured: readonly WeComRecipient[], env: NodeJS.ProcessEnv): WeComRecipient[] {
  const list = configured.map(item => ({ userId: item.userId.trim(), label: item.label.trim() }))
  if (!list.some(item => item.label === WECOM_DEFAULT_LABEL)) {
    list.push({ label: WECOM_DEFAULT_LABEL, userId: (env[WECOM_DEFAULT_USER_ENV] ?? '').trim() })
  }
  return list
}

/**
 * Read credential environment variables without logging their values.
 * @param names - configured variable names.
 * @param env - process environment.
 * @returns both values, or undefined when either is missing.
 */
export function readWeComCredentials(
  names: { readonly corpIdEnv: string; readonly secretEnv: string }, env: NodeJS.ProcessEnv,
): { corpId: string; secret: string } | undefined {
  const corpId = env[names.corpIdEnv]?.trim() ?? ''
  const secret = env[names.secretEnv]?.trim() ?? ''
  if (corpId === '' || secret === '') return undefined
  return { corpId, secret }
}

/**
 * Reject a blank id or any value that is not an address-book UserID.
 * A member whose department record has no name uses the UserID as the label, so the two can match.
 * @param userId - candidate `touser`.
 */
export function assertWecomUserId(userId: string): void {
  const id = userId.trim()
  if (id === '') throw new WeComSendError('missing-userid', 'WeCom UserID is not configured')
  if (!WECOM_USER_ID.test(id)) throw new WeComSendError('display-name', 'WeCom touser must be the address-book UserID')
}

/**
 * Whether another click would repeat a completed send.
 * @param sentAt - prior successful send time, when one exists.
 * @param confirmRepeat - operator confirmed the repeat.
 * @returns `send` or `confirm`.
 */
export function repeatDecision(sentAt: number | undefined, confirmRepeat: boolean): 'send' | 'confirm' {
  if (sentAt === undefined || confirmRepeat) return 'send'
  return 'confirm'
}

/**
 * KPI text that accompanies the overview image.
 * @param overview - derived counts.
 * @returns a short plain-text body under WeCom's text limit.
 */
export function wecomOverviewText(overview: ComplianceOverview): string {
  const lines = [
    '商品违禁检测概览',
    `要改 ${overview.fix}　需确认 ${overview.confirm}　暂无法判定 ${overview.unchecked}`,
    '优先处理：',
    ...overview.priority.slice(0, 8).map((action, index) => `${index + 1}. ${action.productName}：${action.summary}`),
  ]
  const text = lines.join('\n')
  return text.length <= 2000 ? text : `${text.slice(0, 1999)}…`
}

/** JSON body of one application message. Credentials are not fields of this value. */
export interface WeComAppMessage {
  readonly touser: string
  readonly msgtype: 'image' | 'text' | 'file'
  readonly agentid: number
  readonly image?: { readonly media_id: string }
  readonly text?: { readonly content: string }
  readonly file?: { readonly media_id: string }
}

const wecomPayload = z.object({
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  access_token: z.string().optional(),
  expires_in: z.number().optional(),
  media_id: z.string().optional(),
  invaliduser: z.string().optional(),
})
type WeComPayload = z.infer<typeof wecomPayload>

/**
 * Send the overview image, then KPI text, then the Excel file, to one UserID.
 * @param input - credentials, one UserID, and the two attachments.
 * @returns the three message bodies in send order and the access-token expiry hint.
 */
export async function sendWecomOverview(input: {
  readonly agentId: number
  readonly corpId: string
  readonly secret: string
  readonly userId: string
  readonly label: string
  readonly png: Uint8Array
  readonly excel: Uint8Array
  readonly excelName: string
  readonly text: string
  readonly recentSends: readonly number[]
  readonly now: number
  readonly fetch: typeof fetch
  readonly origin?: string
}): Promise<{ messages: readonly WeComAppMessage[]; sentAt: readonly number[] }> {
  assertWecomUserId(input.userId)
  const recent = input.recentSends.filter(at => input.now - at < 60_000)
  if (recent.length + WECOM_MESSAGES_PER_FORWARD > WECOM_PER_USER_PER_MINUTE) {
    throw new WeComSendError('rate-limited', 'WeCom per-member application message limit reached')
  }
  const origin = input.origin ?? WECOM_ORIGIN
  const token = await accessToken(input.fetch, origin, input.corpId, input.secret)
  const imageId = await upload(input.fetch, origin, token, 'image', 'overview.png', input.png, 'image/png')
  const fileId = await upload(input.fetch, origin, token, 'file', input.excelName, input.excel, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const messages: WeComAppMessage[] = [
    { touser: input.userId, msgtype: 'image', agentid: input.agentId, image: { media_id: imageId } },
    { touser: input.userId, msgtype: 'text', agentid: input.agentId, text: { content: input.text } },
    { touser: input.userId, msgtype: 'file', agentid: input.agentId, file: { media_id: fileId } },
  ]
  for (const message of messages) await sendMessage(input.fetch, origin, token, message)
  return { messages, sentAt: [input.now, input.now, input.now] }
}

async function accessToken(fetchImpl: typeof fetch, origin: string, corpId: string, secret: string): Promise<string> {
  const url = new URL('/cgi-bin/gettoken', origin)
  url.searchParams.set('corpid', corpId)
  url.searchParams.set('corpsecret', secret)
  const payload = await readPayload(await fetchImpl(url))
  if (payload.errcode !== 0 || typeof payload.access_token !== 'string' || payload.access_token === '') {
    throw rejected(payload, 'WeCom token request failed')
  }
  return payload.access_token
}

async function upload(
  fetchImpl: typeof fetch, origin: string, token: string, type: 'image' | 'file',
  filename: string, bytes: Uint8Array, mediaType: string,
): Promise<string> {
  const url = new URL('/cgi-bin/media/upload', origin)
  url.searchParams.set('access_token', token)
  url.searchParams.set('type', type)
  const form = new FormData()
  form.set('media', new Blob([new Uint8Array(bytes)], { type: mediaType }), filename)
  const payload = await readPayload(await fetchImpl(url, { method: 'POST', body: form }))
  if (payload.errcode !== 0 || typeof payload.media_id !== 'string' || payload.media_id === '') throw rejected(payload, 'WeCom media upload failed')
  return payload.media_id
}

async function sendMessage(fetchImpl: typeof fetch, origin: string, token: string, message: WeComAppMessage): Promise<void> {
  const url = new URL('/cgi-bin/message/send', origin)
  url.searchParams.set('access_token', token)
  const payload = await readPayload(await fetchImpl(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message),
  }))
  const invalid = payload.invaliduser?.trim() ?? ''
  if (payload.errcode === 0 && invalid === '') return
  const code = payload.errcode === 0 ? 81013 : payload.errcode
  throw rejected({ ...payload, errcode: code, errmsg: invalid === '' ? payload.errmsg : `invaliduser:${invalid}` }, 'WeCom message send failed')
}

async function readPayload(response: Response): Promise<WeComPayload> {
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    // A non-JSON body is a failed send, not a credential problem.
    void error
    throw new WeComSendError('wecom-rejected', 'WeCom returned an unreadable response')
  }
  const result = wecomPayload.safeParse(parsed)
  if (!result.success) throw new WeComSendError('wecom-rejected', 'WeCom returned an unreadable response')
  return result.data
}

function rejected(payload: WeComPayload, message: string): WeComSendError {
  return new WeComSendError('wecom-rejected', message, {
    ...(typeof payload.errcode === 'number' ? { wecomCode: payload.errcode } : {}),
    ...(typeof payload.errmsg === 'string' && payload.errmsg !== '' ? { wecomError: payload.errmsg } : {}),
  })
}

/**
 * Explain a WeCom errcode in Chinese for the operator.
 * @param code - numeric errcode, when WeCom sent one.
 * @param errmsg - errmsg or `invaliduser:` detail, when present.
 * @returns one sentence. It does not include credential values.
 */
export function explainWeComFailure(code: number | undefined, errmsg: string | undefined): string {
  const known = code === 40014 || code === 41001 || code === 42001 ? '企业微信访问凭证无效或已过期，请联系管理员核对服务机上的企业 ID 和应用 Secret'
    : code === 45009 ? '发送过于频繁，企业微信限制同一成员每分钟 30 次应用消息，请稍后再试'
      : code === 81013 || errmsg?.startsWith('invaliduser:') ? '该成员不在「Agent应用」的可见范围内，或 UserID 不是通讯录中的成员 ID'
        : code === 60011 ? '应用无权向该成员发消息，请确认可见范围包含该 UserID'
          : code === 60020 ? '企业微信拒绝了服务器出口 IP。需要由管理员把该出口的公网 IPv4 加入企业可信 IP'
            : '企业微信没有接受这次发送'
  const suffix = code === undefined ? '' : `（${code}${errmsg === undefined || errmsg === '' ? '' : ` ${errmsg}`}）`
  return `${known}${suffix}`
}

/** How long a successful department read is reused. Opening the dialog does not call WeCom again inside this window. */
export const WECOM_DIRECTORY_TTL_MS = 10 * 60 * 1000
/** How long a failed department read is reused before another attempt. */
export const WECOM_DIRECTORY_FAILURE_TTL_MS = 60 * 1000
/** Department whose members the self-built app lists. Config may replace it. This is not a secret. */
export const WECOM_DEFAULT_DEPARTMENT = '温州包罗'

/** Why a live department read cannot be shown. The client localizes this. Errcode text is not included. */
export type WecomDirectoryBlock = 'forbidden' | 'untrusted-ip' | 'network' | 'unavailable'

/** Process-local token and member list. The token never leaves this object. */
export interface WecomDirectoryCache {
  token?: { value: string; until: number }
  fresh?: { at: number; departmentName: string; members: readonly WeComRecipient[] }
  blocked?: { at: number; departmentName: string; block: WecomDirectoryBlock }
}

const directoryPayload = z.object({
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  access_token: z.string().optional(),
  expires_in: z.number().optional(),
  department: z.array(z.object({
    id: z.number(),
    name: z.string(),
    parentid: z.number().optional(),
  })).optional(),
  userlist: z.array(z.object({
    userid: z.string(),
    name: z.string().optional(),
  })).optional(),
})

type DirectoryPayload = z.infer<typeof directoryPayload>
type DirectoryFailure = { ok: false; block: WecomDirectoryBlock; code?: number }
type DirectoryBody = { ok: true; payload: DirectoryPayload } | DirectoryFailure

/**
 * Read name and userid for one department the app can already see.
 * Demo mode must not call this. The result drops every other address-book field.
 * @param input - app credentials, the department name, and the process cache.
 * @returns members, or a block the dialog can show. The access token is not returned.
 */
export async function readWecomDirectory(input: {
  readonly corpId: string
  readonly secret: string
  readonly departmentName: string
  readonly fetch: typeof fetch
  readonly now: number
  readonly cache: WecomDirectoryCache
  readonly origin?: string
}): Promise<{ ok: true; members: readonly WeComRecipient[] } | { ok: false; block: WecomDirectoryBlock }> {
  const departmentName = input.departmentName.trim()
  const fresh = input.cache.fresh
  if (fresh !== undefined && fresh.departmentName === departmentName && input.now - fresh.at < WECOM_DIRECTORY_TTL_MS) {
    return { ok: true, members: fresh.members }
  }
  const blocked = input.cache.blocked
  if (blocked !== undefined && blocked.departmentName === departmentName && input.now - blocked.at < WECOM_DIRECTORY_FAILURE_TTL_MS) {
    return { ok: false, block: blocked.block }
  }
  if (departmentName === '') return rememberFailure(input.cache, departmentName, input.now, 'unavailable')
  const origin = input.origin ?? WECOM_ORIGIN
  return await loadDirectory(input, departmentName, origin, true)
}

async function loadDirectory(
  input: {
    readonly corpId: string
    readonly secret: string
    readonly fetch: typeof fetch
    readonly now: number
    readonly cache: WecomDirectoryCache
  },
  departmentName: string,
  origin: string,
  allowRetry: boolean,
): Promise<{ ok: true; members: readonly WeComRecipient[] } | { ok: false; block: WecomDirectoryBlock }> {
  const token = await directoryToken(input, origin)
  if (!token.ok) return rememberFailure(input.cache, departmentName, input.now, token.block)
  const listed = await directoryGet(input.fetch, departmentUrl(origin, token.token))
  if (!listed.ok) return retryOrRemember(input, departmentName, origin, allowRetry, listed)
  const ids = visibleDepartmentIds(listed.payload.department ?? [], departmentName)
  if (ids === undefined) return rememberFailure(input.cache, departmentName, input.now, 'forbidden')
  const members: WeComRecipient[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    const page = await directoryGet(input.fetch, memberUrl(origin, token.token, id))
    if (!page.ok) return retryOrRemember(input, departmentName, origin, allowRetry, page)
    for (const user of page.payload.userlist ?? []) {
      const userId = user.userid.trim()
      if (!WECOM_USER_ID.test(userId) || seen.has(userId)) continue
      const name = user.name?.trim() ?? ''
      seen.add(userId)
      members.push({ userId, label: name === '' ? userId : name })
    }
  }
  delete input.cache.blocked
  input.cache.fresh = { at: input.now, departmentName, members }
  return { ok: true, members }
}

async function retryOrRemember(
  input: {
    readonly corpId: string
    readonly secret: string
    readonly fetch: typeof fetch
    readonly now: number
    readonly cache: WecomDirectoryCache
  },
  departmentName: string,
  origin: string,
  allowRetry: boolean,
  failure: DirectoryFailure,
): Promise<{ ok: true; members: readonly WeComRecipient[] } | { ok: false; block: WecomDirectoryBlock }> {
  if (allowRetry && failure.code === 42001) {
    delete input.cache.token
    return await loadDirectory(input, departmentName, origin, false)
  }
  return rememberFailure(input.cache, departmentName, input.now, failure.block)
}

function rememberFailure(
  cache: WecomDirectoryCache, departmentName: string, now: number, block: WecomDirectoryBlock,
): { ok: false; block: WecomDirectoryBlock } {
  delete cache.fresh
  cache.blocked = { at: now, departmentName, block }
  return { ok: false, block }
}

/**
 * Department ids the app returned that are the named department or sit under it.
 * An id that was not in the response is never included. Two exact names fail closed.
 * @param departments - departments from `department/list`.
 * @param departmentName - trimmed target name.
 * @returns ids in parent-then-child order, or undefined when the name is missing or repeated.
 */
function visibleDepartmentIds(
  departments: readonly { id: number; name: string; parentid?: number | undefined }[],
  departmentName: string,
): number[] | undefined {
  const visible = departments.filter(department => Number.isSafeInteger(department.id))
  const named = visible.filter(department => department.name.trim() === departmentName)
  if (named.length !== 1) return undefined
  const root = named[0]
  /* v8 ignore next -- length 1 makes this element present */
  if (root === undefined) return undefined
  const children = new Map<number, number[]>()
  for (const department of visible) {
    if (department.parentid === undefined || !Number.isSafeInteger(department.parentid)) continue
    const list = children.get(department.parentid) ?? []
    list.push(department.id)
    children.set(department.parentid, list)
  }
  const ids: number[] = []
  const seen = new Set<number>()
  const visit = (id: number): void => {
    if (seen.has(id)) return
    seen.add(id)
    ids.push(id)
    for (const child of children.get(id) ?? []) visit(child)
  }
  visit(root.id)
  return ids
}

async function directoryToken(
  input: {
    readonly corpId: string
    readonly secret: string
    readonly fetch: typeof fetch
    readonly now: number
    readonly cache: WecomDirectoryCache
  },
  origin: string,
): Promise<{ ok: true; token: string } | DirectoryFailure> {
  const cached = input.cache.token
  if (cached !== undefined && cached.until > input.now) return { ok: true, token: cached.value }
  const url = new URL('/cgi-bin/gettoken', origin)
  url.searchParams.set('corpid', input.corpId)
  url.searchParams.set('corpsecret', input.secret)
  const body = await directoryGet(input.fetch, url)
  if (!body.ok) return body
  const token = body.payload.access_token
  if (token === undefined || token === '') return { ok: false, block: 'unavailable', code: 0 }
  const expires = body.payload.expires_in
  const until = typeof expires === 'number' && expires > 120 ? input.now + (expires - 120) * 1000 : input.now
  input.cache.token = { value: token, until }
  return { ok: true, token }
}

function departmentUrl(origin: string, token: string): URL {
  const url = new URL('/cgi-bin/department/list', origin)
  url.searchParams.set('access_token', token)
  return url
}

function memberUrl(origin: string, token: string, departmentId: number): URL {
  const url = new URL('/cgi-bin/user/simplelist', origin)
  url.searchParams.set('access_token', token)
  url.searchParams.set('department_id', String(departmentId))
  url.searchParams.set('fetch_child', '0')
  return url
}

async function directoryGet(fetchImpl: typeof fetch, url: URL): Promise<DirectoryBody> {
  let response: Response
  try {
    response = await fetchImpl(url)
  } catch (error) {
    // A thrown fetch is a network failure. The URL can carry the app secret, so it is not logged.
    void error
    return { ok: false, block: 'network' }
  }
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    void error
    return { ok: false, block: 'unavailable' }
  }
  const result = directoryPayload.safeParse(parsed)
  if (!result.success) return { ok: false, block: 'unavailable' }
  const code = result.data.errcode
  if (code !== 0) return { ok: false, block: directoryBlock(code), ...(code === undefined ? {} : { code }) }
  return { ok: true, payload: result.data }
}

function directoryBlock(code: number | undefined): WecomDirectoryBlock {
  if (code === 60020) return 'untrusted-ip'
  if (code === 60011 || code === 48002) return 'forbidden'
  return 'unavailable'
}
