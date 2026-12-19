/** Shared BC response contract and handoff for publisher-confirmed studio takes. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { inspect, type Project } from './model.ts'

const itemSchema = z.object({
  id:z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), title:z.string(), summary:z.string(), source:z.string(),
  digest:z.string().regex(/^[a-f0-9]{64}$/), selected:z.boolean(), mode:z.enum(['draft','live','reuse']),
  recipe:z.string(), video:z.string().nullable(), poster:z.string().nullable(),
  decision:z.object({ verdict:z.enum(['approve','skip','rework']), comment:z.string(), at:z.string() }).loose().nullable(),
}).loose()
export const edition = z.object({
  date:z.union([z.iso.date(),z.string().regex(/^studio-[a-z0-9-]+$/)]), candidate:z.string(), base:z.string(), revision:z.number().int(),
  layout:z.enum(['card','dialog']), items:z.array(itemSchema),
})
export type Remote = z.infer<typeof edition>
export type Row = Remote['items'][number]
export const overview = z.object({
  versions: z.array(edition),
  shipped: z.array(z.object({ digests: z.record(z.string(), z.string()) })),
})

type Request = (path: string, method?: string, data?: object) => Promise<Response>
type Upload = (name: string) => Promise<string>

/** Bind the publisher's explicit confirmation to an immutable, attached take before login. */
export function confirmedTake(p: Project, key: string, id: string, digest: string) {
  const row = p.items.find(item => item.topic.id === id)
  if (!/^studio-[a-z0-9][a-z0-9-]{0,63}$/.test(key)) throw Error('只允许写入制作批次，不能指定发布版本')
  if (!p.selected || !row?.take || !['pending', 'approve'].includes(row.state) || !row.topic.access.trim()) {
    throw Error('需要已选中、已导入且有开放范围的成片，不接受跳过或返工项')
  }
  const snapshot = inspect(p, row)
  if (snapshot.digest !== digest || row.identity !== digest) throw Error('成片与发布者确认的摘要不符，请重新核对')
  const { page, files } = snapshot
  function hashOf(name: string) {
    const hash = files[name]
    if (!hash) throw Error('成片缺少文件摘要')
    return hash
  }
  const example = page.action?.kind === 'example' ? page.action : undefined
  const { commit: source, paid: _paid, ...topic } = row.topic
  const feature = {
    ...topic, source, selected: true, title: page.title.zh, summary: page.summary.zh,
    titleEn: page.title.en ?? '', summaryEn: page.summary.en ?? '',
    action: page.action?.kind ?? 'none', templateId: example?.templateId ?? '', parameters: example?.parameters ?? {},
    sample: example ? hashOf(example.imageUrl) : null, video: hashOf(page.video), poster: hashOf(page.poster),
  }
  return { key, feature, snapshot, take: row.take, candidate: p.candidate, base: p.base, layout: p.layout }
}

type Take = ReturnType<typeof confirmedTake>

function sameContent(row: Row, take: Take) {
  const expected = take.feature
  return row.id === expected.id && row.video === expected.video && row.poster === expected.poster &&
    row.title === expected.title && row.summary === expected.summary && row.titleEn === expected.titleEn &&
    row.summaryEn === expected.summaryEn && row.action === expected.action && row.templateId === expected.templateId &&
    row.sample === expected.sample && isDeepStrictEqual(row.parameters, expected.parameters)
}

function adopted(row: Row) {
  return row.selected && row.decision?.verdict === 'approve' && row.decision.digest === row.digest && !row.decision.origin
}

/** BC recomputes these fields. Never send client-supplied verdicts in a draft. */
export function draft(row: Row) {
  const { decision: _decision, digest: _digest, ...fields } = row
  return fields
}

/** Match a studio take without accepting a network client or an upload callback. */
export function lookupReady(take: Take, data: z.infer<typeof overview>) {
  const { candidate, feature } = take
  const { id } = feature
  const { versions, shipped } = data
  const priorUse = versions.flatMap(doc => doc.items).find(item => sameContent(item, take) &&
    shipped.some(receipt => receipt.digests[id] === item.digest))
  if (priorUse) return { id, state: 'already-shipped' }
  const batches = versions.filter(doc => doc.date.startsWith('studio-') && doc.candidate === candidate)
  const existing = batches.find(doc => doc.items.some(row => sameContent(row, take) && adopted(row)))
  if (existing) return { batch: existing.date, id, revision: existing.revision, state: 'already-ready' }
  const related = versions.filter(doc => doc.items.some(row => row.video === feature.video || row.id === id))
  return { id, state: related.length ? 'needs-review' : 'not-found', related: related.map(doc => doc.date) }
}

/** Mirror a specific publisher decision. Only studio drafts can be written. */
export async function ready(take: Take, data: z.infer<typeof overview>, request: Request, upload: Upload) {
  const result = lookupReady(take, data)
  if (result.state === 'already-ready' || result.state === 'already-shipped') return result
  const { key, candidate, base, layout, feature, snapshot } = take
  const { id } = feature
  const { versions } = data
  const batches = versions.filter(doc => doc.date.startsWith('studio-') && doc.candidate === candidate)
  const prior = versions.find(doc => doc.date === key)
  if (prior && prior.candidate !== candidate) throw Error('制作批次的录制基准不同')
  const endpoint = 'announcements/' + key
  let doc = prior
  let row = doc?.items.find(item => item.id === id)
  const empty = row && row.selected && !row.decision && !row.video && !row.poster && !row.sample &&
    row.source === feature.source && row.mode === feature.mode && row.recipe === feature.recipe &&
    row.title === feature.title && (!row.summary || row.summary === feature.summary) &&
    (!row.titleEn || row.titleEn === feature.titleEn) && (!row.summaryEn || row.summaryEn === feature.summaryEn) &&
    row.action === feature.action && row.templateId === feature.templateId
  if (!row || empty) {
    if (batches.some(batch => batch.items.some(item => (batch.date !== key || item.id !== id) &&
        (item.id === id || item.video === feature.video)))) {
      throw Error('另一制作批次已有此功能或视频，请先核对原批次')
    }
    for (const [name, hash] of Object.entries(snapshot.files)) {
      if (await upload(name) !== hash) throw Error('上传文件摘要不符')
    }
    const items = prior?.items.map(draft) ?? []
    if (row) {
      const index = items.findIndex(item => item.id === id)
      items[index] = { ...draft(row), video: feature.video, poster: feature.poster,
        titleEn: feature.titleEn, summary: feature.summary, summaryEn: feature.summaryEn }
    } else items.push(feature)
    doc = edition.parse(await (await request(endpoint, 'PUT', {
      revision: prior?.revision ?? 0, candidate, base: prior?.base ?? base, layout: prior?.layout ?? layout,
      items,
    })).json())
    row = doc.items.find(item => item.id === id)
  }
  if (!doc || doc.date !== key || doc.candidate !== candidate || !row?.selected || row.decision ||
      row.source !== feature.source || !sameContent(row, take)) {
    throw Error('BC 已有其他素材、文案或审核意见，未覆盖，请在制作台核对')
  }
  const digest = row.digest
  const decision = await request(endpoint + '/decisions/' + id, 'POST', {
    revision: doc.revision, digest, verdict: 'approve',
    comment: '发布者已确认成片，仅入待发布。制作摘要 ' + snapshot.digest,
  })
  await decision.arrayBuffer()
  const latest = overview.parse(await (await request('announcements')).json())
  const saved = latest.versions.find(item => item.date === key && item.candidate === candidate)
  if (!saved || !saved.items.some(item => sameContent(item, take) && adopted(item) && item.digest === digest)) {
    throw Error('未能确认待发布状态，请先核对 BC 审核记录')
  }
  return { batch: key, id, revision: saved.revision, state: 'ready' }
}
