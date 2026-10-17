// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { TemplateDraft } from '@deepseek-ai/dsh-product-pipeline/template-authoring'
import { TemplateAuthoringPage, type TemplateAuthoringApi } from '../src/client/TemplateAuthoringPage.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const labels: Readonly<Record<string, string>> = zh
const t: TranslateNS<'productPipeline'> = (key, params = {}) => {
  let value = labels[key] ?? key
  for (const [name, content] of Object.entries(params)) value = value.replace(`{${name}}`, String(content))
  return value
}

function readyDraft(): TemplateDraft {
  return {
    schemaVersion: 1,
    id: 'ceddcff6-cab2-49b4-9a8d-529b0d0f94b7', workflowId: 'managed-ceddcff6-cab2-49b4-9a8d-529b0d0f94b7',
    revision: 0, status: 'editing', name: { zh: '人工确认名', en: 'Manual name' },
    description: { zh: '九页', en: 'Nine pages' },
    brand: { id: 'sample', zh: '样例', en: 'Sample', order: 0 },
    category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 0 },
    photography: '原页光线', pages: Array.from({ length: 9 }, (_, index) => ({
      slot: String(index + 1).padStart(2, '0'), framing: '保留原页围法', lockedRects: [],
      width: 40, height: 48, sourceReady: true, maskReady: false, previewReady: false,
      review: 'pending', reviewNote: '',
    })),
    sampleReady: true, workbookReady: true, workbookHints: ['模板中文名 | 工作簿名'],
    paidSubmissions: 0, paidLimit: 18, createdAt: 1, updatedAt: 1,
  }
}

it('prefills labeled workbook values but submits the edited form and all five checks for nine ordered pages', async () => {
  const draft = readyDraft()
  const create = vi.fn<TemplateAuthoringApi['create']>(async () => draft)
  const submit = vi.fn<TemplateAuthoringApi['submit']>(async () => ({ ...draft, confirmedAt: 2, revision: 1 }))
  const api: TemplateAuthoringApi = { list: async () => [], create,
    update: async () => draft, submit, preview: async () => draft, resume: async () => draft }
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('action=prefill') ? ({ fields: {
    '模板中文名': '工作簿名', '模板英文名': 'Workbook name', '中文说明': '九页', '英文说明': 'Nine pages',
    '品牌ID': 'sample', '品牌中文名': '样例', '品牌英文名': 'Sample',
    '类目ID': 'scarf', '类目中文名': '围巾', '类目英文名': 'Scarf', '摄影风格': '原页光线', '页数': '9',
  }, hints: ['模板中文名 | 工作簿名'] }) : draft }))
  vi.stubGlobal('fetch', fetcher)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  render(<TemplateAuthoringPage api={api} capability={{ assetRoute: 'api/product-pipeline/template-asset',
    paidLimit: 18, maxAssetBytes: 25 * 1024 * 1024, paidEnabled: true }}
  templates={[]} onClose={() => undefined} panelRef={{ current: null }} t={t} />)
  fireEvent.change(screen.getByLabelText('上传工作簿预填表单（可选）'), { target: {
    files: [new File(['xlsx'], 'template.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })],
  } })
  await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>('模板中文名').value).toBe('工作簿名') })
  fireEvent.change(screen.getByLabelText('模板中文名'), { target: { value: '人工确认名' } })
  fireEvent.click(screen.getByRole('button', { name: '创建草稿' }))
  await waitFor(() => { expect(create).toHaveBeenCalledWith(expect.objectContaining({
    name: { zh: '人工确认名', en: 'Workbook name' }, pageCount: 9,
  })) })
  expect(screen.getByRole('navigation', { name: '详情页顺序' }).textContent).toContain('09')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '提交内部审核' }).disabled).toBe(true)
  for (const label of ['页数与原文档一致', '逐页顺序与原文档一致', '各页尺寸已核对',
    '原页文字和 logo 的内容及位置保留', '替换区域与保留区域已核对']) {
    fireEvent.click(screen.getByLabelText(label))
  }
  fireEvent.click(screen.getByRole('button', { name: '提交内部审核' }))
  await waitFor(() => { expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    confirmed: { pageCount: true, order: true, dimensions: true, textAndLogo: true, replacementRegions: true },
  })) })
})

it('shows durable paid usage and recovery after a model request fails', async () => {
  const ready = { ...readyDraft(), status: 'review' as const, confirmedAt: 2,
    pages: readyDraft().pages.map(page => ({ ...page, maskReady: true })) }
  const interrupted: TemplateDraft = { ...ready, status: 'interrupted', paidSubmissions: 1, revision: 2 }
  let current: TemplateDraft = ready
  const list = vi.fn<TemplateAuthoringApi['list']>(async () => [current])
  const preview = vi.fn<TemplateAuthoringApi['preview']>(async () => {
    current = interrupted
    throw new Error('图片生成任务超时')
  })
  const api: TemplateAuthoringApi = { list, preview, create: async () => ready,
    update: async () => ready, submit: async () => ready, resume: async () => ready }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  render(<TemplateAuthoringPage api={api} capability={{ assetRoute: 'api/product-pipeline/template-asset',
    paidLimit: 18, maxAssetBytes: 25 * 1024 * 1024, paidEnabled: true }}
  templates={[]} onClose={() => undefined} panelRef={{ current: null }} t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: /人工确认名 · 待审核/u }))
  fireEvent.click(screen.getByRole('button', { name: '生成本页真实样张' }))
  await waitFor(() => {
    expect(list).toHaveBeenCalledTimes(2)
    expect(screen.getByText('图片生成任务超时')).toBeTruthy()
    expect(screen.getByText(/已用付费预览 1\/18/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: '恢复中断草稿' })).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '生成本页真实样张' }).disabled).toBe(true)
  })
})

it('shows every kept preview run side by side and runs the page again with a chosen comparison product', async () => {
  const base = readyDraft()
  const ready: TemplateDraft = { ...base, status: 'review', confirmedAt: 2, extraSamples: 1,
    pages: base.pages.map(page => ({ ...page, maskReady: true, holeMask: 'custom' as const, masterSource: 'reviewed' as const,
      ...(page.slot === '01' ? { previewReady: true, previews: [1, 2] } : {}) })) }
  const preview = vi.fn<TemplateAuthoringApi['preview']>(async () => ready)
  const api: TemplateAuthoringApi = { list: async () => [ready], preview, create: async () => ready,
    update: async () => ready, submit: async () => ready, resume: async () => ready }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  render(<TemplateAuthoringPage api={api} capability={{ assetRoute: 'api/product-pipeline/template-asset',
    paidLimit: 18, maxAssetBytes: 25 * 1024 * 1024, paidEnabled: true }}
  templates={[]} onClose={() => undefined} panelRef={{ current: null }} t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: /人工确认名/u }))
  const runs = screen.getByRole('region', { name: '本页真实样张（2 张，并排对照）' })
  expect([...runs.querySelectorAll('img')].map(image => image.getAttribute('alt')))
    .toEqual(['第 1 次 · 商品 1', '第 2 次 · 商品 2'])
  expect(runs.querySelector('img')?.getAttribute('src')).toContain('name=preview-01-1.png')
  expect(screen.getByText('来源：审核上传')).toBeTruthy()
  expect(screen.getByLabelText<HTMLInputElement>('单独设置叠图洞（比商品区域大，容纳流苏、更长的尾端）').checked).toBe(true)
  fireEvent.change(screen.getByLabelText('本次使用的商品'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: '再跑一次本页样张' }))
  await waitFor(() => { expect(preview).toHaveBeenCalledWith({ id: ready.id, slot: '01', sample: 2 }) })
})
