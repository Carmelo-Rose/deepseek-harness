/** Short-lived BC session. Never forward cookies to a redirect or to package scripts. */
import { createHash } from 'node:crypto'
import { ok } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')

// Compare the reviewed screen with the exact release commit, never the working tree.
export function compatibility(decision, candidate, cwd) {
  const from = decision.reviewedOn
  if (from === candidate) return 'current'
  if (!/^[a-f0-9]{40}$/.test(from) || !/^[a-f0-9]{40}$/.test(candidate)) return 'unknown'
  const git = (...args) => execFileSync('git', args, { cwd, encoding:'utf8', stdio:['ignore','pipe','pipe'] })
  try {
    const paths = new Set()
    if (decision.recipe === 'product-set') {
      for (const name of ['product-pipeline','ui-product-pipeline','tool-product-pipeline']) paths.add('packages/media/' + name)
    }
    if (/^[a-f0-9]{40}$/.test(decision.source)) {
      git('merge-base','--is-ancestor',decision.source,candidate)
      const changed = git('diff-tree','--root','--no-commit-id','-r','--name-only','-z',decision.source)
      for (const name of changed.split('\0')) {
        const match = /^(packages\/[^/]+\/[^/]+|apps\/[^/]+)\//.exec(name)
        if (match && !/\/(?:tests?|__tests__)\/|\.md$/i.test(name)) paths.add(match[1])
      }
    }
    if (!paths.size) return 'unknown'
    const diff = git('diff','--name-only','-z',from,candidate,'--',...[...paths].map(p=>':(literal)'+p))
    return diff.split('\0').some(p=>p && !/\/(?:tests?|__tests__)\/|\.md$|\.spec\.[jt]sx?$/i.test(p)) ? 'changed' : 'unchanged'
  } catch { return 'unknown' }
}
export const types = { mp4:'video/mp4', webm:'video/webm', gif:'image/gif', png:'image/png', jpg:'image/jpeg', webp:'image/webp' }

export function files(page) {
  ok(typeof page.id === 'string' && page.id.length <= 90 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(page.id)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(page.id))
  const names = [page.video, page.poster]
  if (page.action?.kind === 'example') names.push(page.action.imageUrl)
  for (const [i, name] of names.entries()) {
    ok(typeof name === 'string' && /^[a-f0-9]{64}\.(mp4|webm|gif|png|jpg|webp)$/.test(name))
    ok((i === 0) === /\.(mp4|webm|gif)$/.test(name))
  }
  return [...new Set(names)]
}

export function checkBytes(name, bytes) {
  const ext = name.split('.')[1]
  const header = bytes.subarray(0, 1024).toString('latin1')
  const valid = {
    mp4: header.slice(4, 8) === 'ftyp' && !['avif','heic'].includes(header.slice(8,12)),
    webm: header.startsWith('\x1aE\xdf\xa3') && header.includes('webm'),
    gif: /^GIF8[79]a/.test(header), jpg: header.startsWith('\xff\xd8\xff'),
    png: header.startsWith('\x89PNG\r\n\x1a\n'),
    webp: header.startsWith('RIFF') && header.slice(8,12) === 'WEBP',
  }
  if (!valid[ext] || hash(bytes) !== name.slice(0,64)) throw Error('type-or-digest')
}

export async function connect(env = process.env) {
  const { BC_URL, BC_USER:username, BC_PASSWORD:password } = env
  const url = new URL(BC_URL)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) ||
      !username || !password) throw Error('BC configuration')
  let cookie
  async function request(path, body) {
    const response = await fetch(url.origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(120000),
      headers:{ Origin:url.origin, 'Content-Type':'application/json', ...(cookie ? { Cookie:cookie } : {}) },
      body:body && JSON.stringify(body),
    })
    if (!response.ok) throw Error('BC-HTTP-' + response.status)
    return response
  }
  const res = await request('auth/login', { username, password })
  cookie = res.headers.getSetCookie().find(s => s.startsWith('console-sid='))?.split(';')[0]
  if (!cookie) throw Error('BC session missing')
  return {
    origin:url.origin,
    async shipped(date, body) {
      return (await request('announcements/' + date + '/shipped', body)).json()
    },
    async snapshot(date, revision) {
      return (await request('announcements/' + date + '/publication?revision=' + revision)).json()
    },
    async download(name) {
      const [key, ext] = name.split('.')
      const response = await request('announcements/media/' + key)
      const size = Number(response.headers.get('content-length'))
      if (response.headers.get('content-type')?.split(';')[0] !== types[ext] ||
          !(size > 0 && size <= (/mp4|webm|gif/.test(ext) ? 100 : 12) * 1024 ** 2)) throw Error('type-or-size')
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length !== size) throw Error('incomplete')
      return bytes
    },
    close: () => request('auth/logout', {}),
  }
}
