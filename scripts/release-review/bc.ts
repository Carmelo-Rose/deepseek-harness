/** Agent handoff. BC alone owns the selection and verdicts. No deployment or approval commands. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { inspect, json, mediaDir, project, root, save, sha256, topicsSchema, type Project } from './model.ts'
import { choose } from './review.ts'
import { commit, contains } from './topics.ts'

const itemSchema = z.object({
  id:z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), title:z.string(), summary:z.string(), source:z.string(),
  digest:z.string().regex(/^[a-f0-9]{64}$/), selected:z.boolean(), mode:z.enum(['draft','live','reuse']),
  recipe:z.string(), video:z.string().nullable(), poster:z.string().nullable(),
  decision:z.object({ verdict:z.enum(['approve','skip','rework']), comment:z.string(), at:z.string() }).loose().nullable(),
}).loose()
const edition = z.object({
  date:z.union([z.iso.date(),z.string().regex(/^studio-[a-z0-9-]+$/)]), candidate:z.string(), base:z.string(), revision:z.number().int(),
  layout:z.enum(['card','dialog']), items:z.array(itemSchema),
})
type Remote = z.infer<typeof edition>
type Row = Remote['items'][number]
const [cmd, folder, id, ...args] = process.argv.slice(2)
const dir = resolve(folder || '.')
let cookie = ''
let origin = ''
async function request(path: string, method='GET', data?: object | Buffer) {
  const binary = Buffer.isBuffer(data)
  const headers = { Origin:origin, Connection:'close', ...(cookie ? { Cookie:cookie } : {}), 'Content-Type':binary?'application/octet-stream':'application/json' }
  const body = (() => {
    if (!data) return undefined
    return binary ? new Uint8Array(data) : JSON.stringify(data)
  })()
  const res = await fetch(origin + '/api/' + path, {
    redirect:'error', method, signal:AbortSignal.timeout(120000),
    // Recording blocks this process longer than BC's idle connection timeout.
    headers,
    ...(body === undefined ? {} : { body }),
  })
  if (!res.ok) throw Error(`BC HTTP ${res.status} · ${(await res.text()).slice(0, 300)}`)
  return res
}
async function login() {
  const url = new URL(process.env.BC_URL || '')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)))) {
    throw Error('BC_URL 需要 HTTPS 站点或本机回环地址')
  }
  origin = url.origin
  const username = process.env.BC_USER, password = process.env.BC_PASSWORD
  if (!username || !password) throw Error('请在制作机环境提供专用 BC_USER 和 BC_PASSWORD')
  const res = await request('auth/login','POST',{ username,password })
  cookie = res.headers.getSetCookie().find(value=>value.startsWith('console-sid='))?.split(';')[0] || ''
  if (!cookie) throw Error('BC 未签发会话')
}
async function put(doc: Remote, items: object[]) {
  const { revision, candidate, base, layout } = doc
  const res = await request('announcements/'+doc.date,'PUT',{ revision,candidate,base,layout,items })
  const saved = edition.parse(await res.json())
  console.log('已写入 BC', saved.date, '修订', saved.revision)
}
function draft(row: Row) {
  const { decision: _decision, digest: _digest, ...fields } = row
  return fields
}
function needsTake(row: Row) {
  return row.selected && (row.decision?.verdict === 'rework' || (!row.decision && (!row.video || !row.poster)))
}
function topic(row: Row, p: Project) {
  return topicsSchema.parse(json(join(dir,'topics.json'))).find(t=>t.id===row.id && t.access && t.commit===row.source &&
    t.mode===row.mode && t.recipe===row.recipe && contains(t.commit,p.candidate))
}
async function deliver(doc:Remote, row:Row, p:Project, take:string) {
  const local = topic(row,p)
  if (!local) throw Error('本机选题、模式或来源与 BC 不符，请核对选题')
  const current = inspect(p,{ topic:local,take,revision:1,state:'pending' })
  const path = mediaDir(take,p.date,row.id)
  const upload = async (name:string) => {
    const bytes = readFileSync(join(path,name))
    if (sha256(bytes)!==current.files[name]) throw Error('读取时素材已变化')
    const res = await request('announcements/media?name='+encodeURIComponent(row.id+'-'+name),'POST',bytes)
    const file = z.object({ hash:z.string() }).parse(await res.json())
    if (file.hash!==current.files[name]) throw Error('远端素材校验不符')
    return file.hash
  }
  const page = current.page
  const next = { ...draft(row), video:await upload(page.video), poster:await upload(page.poster),
    summary:row.summary || page.summary.zh, titleEn:row.titleEn || page.title.en || '', summaryEn:row.summaryEn || page.summary.en || '' }
  if (row.decision?.verdict==='rework' && next.video===row.video && next.poster===row.poster) {
    throw Error('仍为原素材，请核对返工要求')
  }
  await put(doc,doc.items.map(item=>item.id===row.id ? next : draft(item)))
}
async function run() {
  if (!folder || !['suggest','queue','work','produce','upload','export'].includes(cmd || '')) {
    throw Error('pnpm demo:bc suggest|queue|work|produce|upload|export PROJECT [ID ...]')
  }
  const p = project.parse(json(join(dir,'project.json')))
  const batch = join(dir,'batch.json')
  const key = existsSync(batch) ? z.object({ key:z.string().regex(/^studio-[a-z0-9-]+$/) }).parse(json(batch)).key : p.date
  if (cmd==='export' && key!==p.date) throw Error('请在 BC 待发布列表中将成片加入具体版本后再导出')
  await login()
  const data = z.object({ versions:z.array(edition) }).parse(await (await request('announcements')).json())
  const existing = data.versions.find(d=>d.date===key)
  if (existing && existing.candidate!==p.candidate) throw Error('BC 候选版本与本机不一致，未改动任何选题')
  if (cmd==='suggest') {
    const list = topicsSchema.parse(json(join(dir,'recommendations.json')))
    const doc = existing || { date:key,candidate:p.candidate,base:p.base,revision:0,layout:p.layout,items:[] }
    const additions = list.filter(t=>!doc.items.some(i=>i.id===t.id) && t.access.trim() && contains(t.commit,p.candidate))
      .map(({ commit: source, paid: _paid, ...fields }) => ({
        ...fields, source, selected: false, action: fields.recipe === 'product-set' ? 'open' : 'none',
      }))
    if (!additions.length) { console.log('没有新增选题'); return }
    await put(doc,[...doc.items.map(draft),...additions])
    return
  }
  if (!existing) throw Error('请先同步选题')
  const doc = existing
  if (cmd==='queue' || cmd==='work') {
    const queue = doc.items.filter(needsTake)
    save(join(dir,'bc-queue.json'),{ revision:doc.revision,candidate:doc.candidate,queue })
    console.log(JSON.stringify(queue.map(i => ({
      id: i.id, title: i.title, mode: i.mode, recipe: i.recipe, feedback: i.decision?.comment, digest: i.digest,
    })), null, 2))
    if (cmd==='work') {
      for (const row of queue) {
        if (row.decision || row.mode!=='draft' || row.recipe!=='product-set' || !topic(row,p)) {
          console.log(row.id,'需按反馈、脚本或费用条件单独处理')
          continue
        }
        const result=spawnSync(process.execPath,[join(import.meta.dirname,'bc.ts'),'produce',dir,row.id,row.digest],
          { cwd:root,stdio:'inherit',windowsHide:true })
        if (result.status!==0) throw Error('自动制作暂停，请先核对上一次执行结果')
      }
    }
    return
  }
  if (cmd==='export') {
    const res = await request(`announcements/${doc.date}/export?revision=${doc.revision}`)
    const archive = join(dir, `bc-${doc.date}-r${doc.revision}.zip`)
    writeFileSync(archive,new Uint8Array(await res.arrayBuffer()),{ flag:'wx' })
    console.log(archive)
    return
  }
  const row = doc.items.find(i=>i.id===id)
  if (!row || !needsTake(row)) throw Error('未选中、已提交或无需返工，不重复制作')
  if (args[0]!==row.digest) throw Error('请先读取最新队列并提供该项完整摘要')
  if (cmd==='upload') {
    if (!args[1]) throw Error('请指定样片审核目录')
    await deliver(doc,row,p,resolve(args[1]))
    return
  }
  const source = topic(row,p)
  if (!source || source.recipe!=='product-set' || commit('HEAD')!==p.candidate) throw Error('需要匹配候选及自动录制脚本，其他选题请制作后使用 upload')
  const job = join(dir,'bc-takes',sha256(JSON.stringify([doc.date,row.id,row.digest,row.decision?.at])))
  mkdirSync(job,{ recursive:true })
  const file=join(job,'project.json')
  if (!existsSync(file)) {
    const single:Project = { ...p,layout:doc.layout,items:[],log:[],selected:false }
    choose(single,[source],[row.id])
    writeFileSync(file,JSON.stringify(single),{ flag:'wx' })
  }
  let item = project.parse(json(file)).items[0]
  if (item === undefined) throw Error('制作任务没有条目')
  if (item.state==='selected') {
    const env={ ...process.env }
    delete env.BC_USER
    delete env.BC_PASSWORD
    const child=spawnSync(process.execPath,[join(import.meta.dirname,'index.ts'),'produce',job,row.id,...args.slice(1)],
      { cwd:root,stdio:'inherit',windowsHide:true,env })
    if (child.status!==0) throw Error('未提交成片，请核对任务目录 '+job)
    item = project.parse(json(file)).items[0]
    if (item === undefined) throw Error('制作任务没有条目')
  }
  if (!item.take || item.state!=='pending') throw Error('请先核对中断的制作任务 '+job)
  await deliver(doc,row,p,item.take)
}
try { await run() } catch(error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode=1
} finally {
  if (cookie) await request('auth/logout','POST').catch(() => { console.warn('BC 会话未能主动退出') })
}
