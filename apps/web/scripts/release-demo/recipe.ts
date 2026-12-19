import { createHash } from 'node:crypto'
import { readFile, readdir, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'

export const root = resolve(import.meta.dirname, '../../../..')
export const templates = join(root, 'packages/media/product-pipeline/templates')
export const product = {
  code: '蓝色棒球帽 H-026', template: 'hat-closeup-ulzzang-v2', label: '年轻人群25-40',
  range: 'all', parameters: { code: '', brand: '', name: '', material: '', size: '' },
}
export const viewport = { width: 1280, height: 800 }
export type Mode = { kind: 'draft' } | { kind: 'live' } | { kind: 'reuse'; source: string }
export function options(args: string[]) {
  const { values } = parseArgs({ args, options: {
    date: { type: 'string' }, layout: { type: 'string', default: 'card' },
    input: { type: 'string' }, reuse: { type: 'string' }, live: { type: 'boolean' },
    'allow-paid': { type: 'boolean' }, speed: { type: 'string', default: '1' },
  } })
  const { date, layout, input, reuse, live } = values
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0, 10) !== date) throw Error('请用 --date 指定有效的公告日期 YYYY-MM-DD')
  if (layout !== 'card' && layout !== 'dialog') throw Error('请选择 card 或 dialog')
  if (live && reuse !== undefined || Boolean(live) !== Boolean(values['allow-paid'])) {
    throw Error('真实生成必须单独指定 --live --allow-paid，不能与 --reuse 同用')
  }
  if ((live || reuse !== undefined) && !input) throw Error('请用 --input 指定获准使用的商品原图目录')
  if (reuse !== undefined && !reuse.trim()) throw Error('请指定之前的实录目录')
  let mode: Mode = { kind: 'draft' }
  if (live) mode = { kind: 'live' }
  else if (reuse !== undefined) mode = { kind: 'reuse', source: resolve(reuse) }
  const speed = Number(values.speed)
  if (![1, 1.25, 1.5, 2].includes(speed)) throw Error('支持的速度为 1、1.25、1.5 或 2')
  return { date, layout, mode, speed, input: input ? resolve(input) : undefined }
}
export type Options = ReturnType<typeof options>
export const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')
export async function originals(directory: string) {
  const names = (await readdir(directory)).sort()
  if (!names.length) throw Error('缺少商品原图')
  return Promise.all(names.map(async (name) => {
    const file = join(directory, name)
    if (!/\.(jpe?g|png)$/i.test(name) || !(await lstat(file)).isFile()) throw Error('原图目录只能包含普通 JPG 或 PNG 文件')
    return { name, hash: digest(await readFile(file)) }
  }))
}
export async function fingerprint(directory: string, prompt: string) {
  const folder = join(templates, product.template)
  const template = await Promise.all((await readdir(folder)).sort().map(async name =>
    ({ name, hash: digest(await readFile(join(folder, name))) })))
  return { product, template, prompt, inputs: await originals(directory) }
}
export type Fingerprint = Awaited<ReturnType<typeof fingerprint>>
export interface Receipt { path: string; sha256: string }
interface ProductJob {
  id: string
  status: string
  request: {
    relativePath: string
    workflowId: string
    range?: string
    mainBackend: string
    onlyMain?: string[]
    onlySlots?: string[]
    retryMain?: boolean
    parameters?: unknown
  }
  sourceManifest: Fingerprint['inputs']
  settled?: { jobId: string; overall: string; relativePath: string; publishedFiles: string[] }
  published: Receipt[]
  cloudConfig: { model: string }
}
export function matchJob(job: ProductJob, key: Fingerprint, id: string): Receipt[] {
  const request = job?.request
  const sources = job?.sourceManifest?.map(({ name, hash }) => ({ name, hash }))
  if (!/^product-set-[a-f0-9-]+$/.test(id) || job?.id !== id || job.status !== 'completed'
    || job.settled?.overall !== 'succeeded' || job.settled.jobId !== id || job.settled.relativePath !== product.code
    || request?.relativePath !== product.code || request.workflowId !== product.template || (request.range ?? 'all') !== product.range
    || request.onlyMain || request.onlySlots || request.retryMain
    || !isDeepStrictEqual(request.parameters ?? product.parameters, product.parameters)
    || !Array.isArray(sources) || !key.inputs.length || sources.length !== key.inputs.length
    || !key.inputs.every(input => sources.some(source => isDeepStrictEqual(input, source)))) {
    throw Error('任务未全部完成，或货号、原图、模板、参数与本次操作不符')
  }
  const files: Receipt[] = job.published
  const published = job.settled.publishedFiles
  if (!Array.isArray(files) || !Array.isArray(published) || files.length !== published.length
    || new Set(files.map(file => file.path)).size !== files.length
    || files.some(f => !/^(主图|SKU|images)\/[^/\\\0]+\.(jpg|jpeg|webp|png)$/i.test(f.path)
      || !/^[a-f0-9]{64}$/.test(f.sha256) || !published.includes(f.path))
    || !['主图/', 'SKU/', 'images/'].every(prefix => files.some(file => file.path.startsWith(prefix)))) {
    throw Error('缺少完整的主图、SKU 或详情图发布凭证')
  }
  return files.map(({ path, sha256 }) => ({ path, sha256 }))
}
export async function verifiedResults(run: string, key: Fingerprint, jobId?: string) {
  const read = async (name: string) => JSON.parse(await readFile(join(run, name), 'utf8'))
  const record = await read('request.json')
  if (record.mode !== 'live' || !isDeepStrictEqual(key, record.key)) throw Error('只能复用原图、模板版本、参数和需求完全一致的实录')
  const prior = jobId === undefined ? await read('result.json') : undefined
  const id: string = jobId ?? prior.jobId
  if (typeof id !== 'string' || !/^product-set-[a-f0-9-]+$/.test(id)) throw Error('无效的套图任务编号')
  const jobs = await read('home/storages/product_jobs.json')
  const job: ProductJob = jobs.tables.jobs[id]
  const files = matchJob(job, key, id)
  if (prior && !isDeepStrictEqual(files, prior.files)) throw Error('原任务成品清单已变更')
  for (const file of files) {
    const path = join(run, 'output', product.code, file.path)
    if (!(await lstat(path)).isFile() || digest(await readFile(path)) !== file.sha256) throw Error('成品与生成记录不匹配')
  }
  return { jobId: id, files, backend: job.request.mainBackend, model: job.cloudConfig.model }
}
