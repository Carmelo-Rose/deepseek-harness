import { describe, expect, it } from 'vitest'
import type { ComplianceAsset, ComplianceAssetId, ComplianceProduct, ComplianceProductId, ComplianceRecognition } from '../src/types.ts'
import type { MasterWorkbookSnapshot } from '../src/master-workbook.ts'
import { evaluateMasterProduct, type MasterEvaluationOptions } from '../src/master-evaluate.ts'
import { WORKBOOK_UNBOUND_SUMMARY } from '../src/presentation.ts'

const id = (value: string): ComplianceAssetId => value as ComplianceAssetId
const product = (assets: ComplianceAsset[], recognition: ComplianceRecognition[] = []): ComplianceProduct => ({
  id: 'product' as ComplianceProductId, name: '商品', state: 'completed', assets, recognition, coverage: [], findings: [],
})
const text = (value: string): ComplianceAsset => ({
  id: id('detail-text'), relativePath: 'detail/1.txt', part: 'detail', kind: 'text', texts: [{ location: 'L1', text: value }],
})
const snapshot: MasterWorkbookSnapshot = { size: 123, mtimeMs: 456, rows: [
  { row: 2, code: '12345678', name: '商品甲', composition: '100%聚酯纤维', size: '180cm*50cm', approval: 'checked' },
  { row: 3, code: '87654321', name: '商品乙', composition: '100%棉', size: '60cm*40cm', approval: 'unchecked' },
] }
const sourceImage: ComplianceAsset = { id: id('image'), relativePath: 'detail/2.png', part: 'detail', kind: 'image' }
const recognition = (observations: ComplianceRecognition['observations']): ComplianceRecognition => ({
  key: 'hash', assetId: id('image'), text: '商品编码：99999999', observations, uncertain: false,
})
const observation = (description: string, scope: 'product' | 'shop' | 'uncertain' = 'product') => ({
  kind: 'text' as const, scope, description, box: { x: 1, y: 2, width: 50, height: 20 },
})

const evaluate = (p: ComplianceProduct, ref: MasterWorkbookSnapshot | undefined,
  options: Partial<Omit<MasterEvaluationOptions, 'sheetName'>> = {}) => evaluateMasterProduct(p, ref, {
  sheetName: '2026秋冬款', sizeDefaultUnit: 'cm', ...options,
})

describe('evaluate product against workbook', () => {
  it('accepts matching scarf dimensions without a fringe declaration', () => {
    const p = { ...product([sourceImage], [recognition([
      observation('商品编码：MINISO-62608033'), observation('商品名称：围巾'),
      observation('商品材质：100%聚酯纤维'), observation('商品尺寸：200cm*70cm'),
    ])]), name: '@MINISO-62608033' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, row: 28, code: '62608033', name: '62608033围巾', size: '200cm*70cm' }] }
    const result = evaluate(p, ref)
    expect(result.findings).toEqual([])
    expect(result.match).toMatchObject({ status: 'matched', size: { status: 'match', expected: '200cm*70cm' } })
  })

  const fibres = ['83.4%聚酯纤维', '5.5%锦纶', '4.7%腈纶', '4.1%绵羊毛', '2.3%氨纶']
  const knitReference = { ...snapshot, rows: [{ ...snapshot.rows[0]!, code: '62609132', name: '斑点小狗针织帽',
    composition: fibres.join(''), size: '55-60' }] }
  const knitObservations = (): ComplianceRecognition['observations'] => [
    { ...observation('商品编码：'), box: { x: 161, y: 220, width: 112, height: 24 } },
    { ...observation('MINISO-62609132'), box: { x: 474, y: 218, width: 222, height: 24 } },
    { ...observation('商品名称：'), box: { x: 161, y: 292, width: 112, height: 24 } },
    { ...observation('针织帽'), box: { x: 474, y: 292, width: 78, height: 24 } },
    { ...observation('商品材质：'), box: { x: 161, y: 328, width: 112, height: 24 } },
    ...fibres.map((description, index) => ({ ...observation(description), box: { x: 474, y: 328 + index * 36, width: 180, height: 24 } })),
    { ...observation('商品尺寸：'), box: { x: 161, y: 510, width: 112, height: 24 } },
    { ...observation('55cm-60cm'), box: { x: 474, y: 510, width: 152, height: 24 } },
  ]

  it.each([false, true])('reads the full five-line composition and labelled knit cap with reversed observations=%s', (reverse) => {
    const observations = [...knitObservations()]
    const p = { ...product([sourceImage], [recognition(reverse ? observations.reverse() : observations)]), name: 'MINISO-62609132' }
    const result = evaluate(p, knitReference)
    expect(result.findings).toEqual([])
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.composition).toMatchObject({ status: 'match', evidence: [{ value: fibres.join(''),
      quote: `商品材质：\n${fibres.join('\n')}`, box: { x: 161, y: 328, width: 493, height: 168 } }] })
    expect(result.match.size).toMatchObject({ status: 'match', expected: '55-60', evidence: [{ value: '55cm-60cm' }] })
  })

  it('joins percentage-leading text lines into one recipe and retains their exact quote', () => {
    const source = `商品编码：62609132\n商品名称：针织帽\n商品材质：\n${fibres.join('\n')}\n商品尺寸：55cm-60cm`
    const result = evaluate({ ...product([text(source)]), name: 'MINISO-62609132' }, knitReference)
    expect(result.findings).toEqual([])
    if (result.match?.status === 'matched') expect(result.match.composition.evidence[0]?.quote).toBe(`商品材质：\n${fibres.join('\n')}`)
  })

  it.each(['unrelated', 'ambiguous'] as const)('does not complete a recipe with %s continuation observations', (kind) => {
    const observations = knitObservations().map(item => item.description !== '5.5%锦纶' || kind !== 'unrelated' ? item
      : { ...item, box: { x: 1, y: 364, width: 100, height: 24 } })
    if (kind === 'ambiguous') observations.push({ ...observation('5.5%棉'), box: { x: 474, y: 364, width: 100, height: 24 } })
    const result = evaluate({ ...product([sourceImage], [recognition(observations)]), name: 'MINISO-62609132' }, knitReference)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.composition.status).toBe('uncertain')
  })

  it('retains true percentage differences after reconstructing all recipe lines', () => {
    const observations = knitObservations().map(item => ({ ...item,
      description: item.description.replace('83.4%', '82.4%').replace('2.3%', '3.3%'),
    }))
    const result = evaluate({ ...product([sourceImage], [recognition(observations)]), name: 'MINISO-62609132' }, knitReference)
    expect(result.findings.find(item => item.ruleId === 'master-composition')).toMatchObject({ status: 'issue' })
  })

  it('uses labelled identity instead of an unrelated decorative category word', () => {
    const p = { ...product([text('商品编码：62609132\n商品名称：针织帽\n商品尺寸：55cm-60cm\n秋冬围巾精选')]), name: 'MINISO-62609132' }
    const result = evaluate(p, knitReference)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.size.status).toBe('match')
  })

  it.each(['流苏针织帽', '帽子围巾套装', '围巾'] as const)('compares dimensions independently of %s identity', (name) => {
    const p = { ...product([text(`商品编码：62609132\n商品名称：${name}\n商品尺寸：55cm-60cm`)]), name: 'MINISO-62609132' }
    const result = evaluate(p, { ...knitReference, rows: knitReference.rows.map(row => ({ ...row, name })) })
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.size.status).toBe('match')
  })

  it('retains explicit conflicting product names as an identity conflict', () => {
    const p = { ...product([text('商品编码：62609132\n商品名称：针织帽\n商品名称：围巾\n商品尺寸：55cm-60cm')]), name: 'MINISO-62609132' }
    expect(evaluate(p, knitReference).match?.status).toBe('identity-conflict')
  })

  it.each(['listing', 'title-material'] as const)('keeps a contradictory %s title when parameter names match the workbook', (source) => {
    const p = { ...product([text('商品编码：62609132\n商品名称：针织帽\n商品尺寸：55cm-60cm'),
      ...(source === 'title-material' ? [{ ...text('羊毛围巾'), id: id('title'), part: 'title' as const }] : [])]),
    name: source === 'listing' ? '羊毛围巾' : 'MINISO-62609132',
    ...(source === 'listing' ? { sourceUrl: 'https://item.taobao.com/item.htm?id=12345' } : {}),
    }
    const result = evaluate(p, knitReference)
    expect(result.match?.status).toBe('identity-conflict')
    expect(result.findings.find(finding => finding.ruleId === 'master-code')?.summary).toContain('羊毛围巾')
  })

  it('matches labelled image observations when each field and value are separate boxes', () => {
    const p = { ...product([sourceImage], [recognition([
      { ...observation('商品编码:'), box: { x: 160, y: 221, width: 120, height: 27 } },
      { ...observation('MINISO-12345678'), box: { x: 470, y: 220, width: 222, height: 27 } },
      { ...observation('商品材质:'), box: { x: 160, y: 338, width: 120, height: 26 } },
      { ...observation('面料100%棉'), box: { x: 470, y: 336, width: 149, height: 27 } },
      { ...observation('汗带100%聚酯纤维'), box: { x: 470, y: 373, width: 228, height: 28 } },
      { ...observation('商品尺寸:'), box: { x: 160, y: 424, width: 120, height: 27 } },
      { ...observation('55cm-60cm'), box: { x: 470, y: 424, width: 144, height: 27 } },
      { kind: 'layout', scope: 'product', description: '棒球帽帽檐有磨破须边装饰' },
    ])]), name: '全棉破洞棒球帽' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, name: '破洞棒球帽', composition: '100%棉', size: '55cm-60cm' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.code.status).toBe('match')
    expect(result.match.composition.status).toBe('uncertain')
    expect(result.match.composition.evidence[0]?.value).toContain('汗带100%聚酯纤维')
    expect(result.match.composition.evidence[0]?.quote).toContain('面料100%棉\n汗带100%聚酯纤维')
    expect(result.match.size.status).toBe('match')
    expect(result.findings.map(item => item.ruleId)).toEqual(['master-composition'])
    expect(result.findings[0]?.summary).toContain('不同部位')
  })

  it('reads labelled product parameters emitted as other observations', () => {
    const material = { kind: 'other' as const, scope: 'product' as const, description: '商品材质: 100%聚酯纤维',
      box: { x: 160, y: 381, width: 246, height: 22 } }
    const size = { kind: 'other' as const, scope: 'product' as const, description: '商品尺寸: 200cm*70cm',
      box: { x: 472, y: 425, width: 167, height: 23 } }
    const p = product([sourceImage], [recognition([
      { ...observation('商品编码:'), box: { x: 160, y: 252, width: 115, height: 21 } },
      { ...observation('MINISO-62608033'), box: { x: 472, y: 251, width: 225, height: 24 } },
      { ...observation('商品材质:'), box: { x: 160, y: 381, width: 115, height: 21 } }, material,
      { ...observation('商品尺寸:'), box: { x: 160, y: 425, width: 115, height: 21 } }, size,
    ])])
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, code: '62608033', name: '围巾', size: '200cm*70cm' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.composition).toMatchObject({ status: 'match', evidence: [{ value: '100%聚酯纤维',
      quote: material.description, box: material.box }] })
    expect(result.match.size).toMatchObject({ status: 'match', evidence: [{ value: '200cm*70cm',
      quote: size.description, box: size.box }] })
    expect(result.findings.map(item => item.ruleId)).toEqual([])
  })

  it.each(['shop', 'platform', 'uncertain'] as const)('ignores labelled other parameters from %s observations', (scope) => {
    const p = product([text('商品编码：12345678'), sourceImage], [recognition([
      { kind: 'other', scope, description: '商品材质：100%聚酯纤维' },
      { kind: 'other', scope, description: '商品尺寸：180cm*50cm' },
    ])])
    const result = evaluate(p, snapshot)
    expect(result.match).toMatchObject({ status: 'matched',
      composition: { reason: 'missing-page-value', evidence: [] }, size: { reason: 'missing-page-value', evidence: [] } })
  })

  it('does not interpret descriptive kinds, narrative, other parameters or unlabelled other values as product fields', () => {
    const p = product([text('商品编码：12345678'), sourceImage], [recognition([
      { ...observation('商品材质：'), box: { x: 160, y: 381, width: 115, height: 21 } },
      { kind: 'other', scope: 'product', description: '100%聚酯纤维', box: { x: 472, y: 381, width: 167, height: 23 } },
      { ...observation('商品尺寸：'), box: { x: 160, y: 425, width: 115, height: 21 } },
      { kind: 'other', scope: 'product', description: '180cm*50cm', box: { x: 472, y: 425, width: 167, height: 23 } },
      ...(['layout', 'person', 'brand'] as const).map(kind => ({ kind, scope: 'product' as const,
        description: '商品材质：100%聚酯纤维\n商品尺寸：180cm*50cm' })),
      { kind: 'other', scope: 'product', description: '图片中商品材质为100%聚酯纤维，商品尺寸为180cm*50cm' },
      { kind: 'other', scope: 'product', description: '包装尺寸：180cm*50cm' },
    ])])
    const result = evaluate(p, snapshot)
    expect(result.match).toMatchObject({ status: 'matched',
      composition: { reason: 'missing-page-value', evidence: [] }, size: { reason: 'missing-page-value', evidence: [] } })
  })

  it('retains multiple material components and conflicting values from labelled other parameters', () => {
    const p = product([text('商品编码：12345678'), sourceImage], [recognition([
      { kind: 'other', scope: 'product', description: '商品材质：面料100%聚酯纤维；汗带100%棉' },
      { kind: 'other', scope: 'product', description: '商品尺寸：180cm*50cm' },
      { kind: 'other', scope: 'product', description: '商品尺寸：170cm*50cm' },
    ])])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.composition).toMatchObject({ status: 'uncertain', evidence: [{ value: '面料100%聚酯纤维；汗带100%棉' }] })
    expect(result.findings.find(item => item.ruleId === 'master-composition')?.summary).toContain('不同部位')
    expect(result.match.size).toMatchObject({ status: 'uncertain', reason: 'conflicting-page-values', evidence: [
      { value: '180cm*50cm' }, { value: '170cm*50cm' },
    ] })
  })

  it('does not join a field label to a non-product or spatially unrelated observation', () => {
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]! }] }
    for (const next of [
      { ...observation('12345678', 'shop'), box: { x: 470, y: 220, width: 120, height: 27 } },
      { ...observation('12345678'), box: { x: 470, y: 500, width: 120, height: 27 } },
    ]) {
      const p = product([sourceImage], [recognition([
        { ...observation('商品编码:'), box: { x: 160, y: 221, width: 120, height: 27 } }, next,
      ])])
      expect(evaluate(p, ref).match?.status).toBe('missing-code')
    }
  })

  it('matches a field value placed directly below its label', () => {
    const p = product([sourceImage], [recognition([
      { ...observation('商品编码:'), box: { x: 100, y: 100, width: 120, height: 25 } },
      { ...observation('MINISO-12345678'), box: { x: 100, y: 130, width: 160, height: 25 } },
    ])])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.code.status).toBe('match')
  })

  it('pairs spatially aligned fields even when recognition emits labels and values in separate groups', () => {
    const p = { ...product([sourceImage], [recognition([
      { ...observation('商品编码:'), box: { x: 160, y: 221, width: 120, height: 27 } },
      { ...observation('商品材质:'), box: { x: 160, y: 338, width: 120, height: 26 } },
      { ...observation('商品尺寸:'), box: { x: 160, y: 424, width: 120, height: 27 } },
      { ...observation('MINISO-12345678'), box: { x: 470, y: 220, width: 222, height: 27 } },
      { ...observation('面料100%棉'), box: { x: 470, y: 336, width: 149, height: 27 } },
      { ...observation('汗带100%聚酯纤维'), box: { x: 470, y: 373, width: 228, height: 28 } },
      { ...observation('55cm-60cm'), box: { x: 470, y: 424, width: 144, height: 27 } },
    ])]), name: '棒球帽' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, composition: '100%棉', size: '55cm-60cm' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') {
      expect(result.match.code.status).toBe('match')
      expect(result.match.composition.status).toBe('uncertain')
      expect(result.match.composition.evidence[0]?.value).toContain('汗带100%聚酯纤维')
      expect(result.match.size.status).toBe('match')
    }
  })

  it('keeps the value on the label row when a following remark also starts just below the label', () => {
    const p = product([sourceImage], [recognition([
      { ...observation('商品编码：'), box: { x: 160, y: 255, width: 120, height: 25 } },
      { ...observation('MINISO-12345678'), box: { x: 470, y: 255, width: 220, height: 25 } },
      { ...observation('商品尺寸：'), box: { x: 160, y: 500, width: 120, height: 25 } },
      { ...observation('180cm*50cm'), box: { x: 470, y: 500, width: 140, height: 25 } },
      { ...observation('备注：'), box: { x: 95, y: 545, width: 60, height: 25 } },
      { ...observation('产品图片仅供参考,请以产品实际为准。'), box: { x: 95, y: 570, width: 600, height: 50 } },
    ])])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.size).toMatchObject({ status: 'match', evidence: [{ value: '180cm*50cm' }] })
  })

  it('does not choose one of two different values aligned with the same field', () => {
    const p = product([sourceImage], [recognition([
      { ...observation('商品编码:'), box: { x: 160, y: 221, width: 120, height: 27 } },
      { ...observation('12345678'), box: { x: 470, y: 220, width: 120, height: 27 } },
      { ...observation('87654321'), box: { x: 470, y: 220, width: 120, height: 27 } },
    ])])
    expect(evaluate(p, snapshot).match?.status).toBe('missing-code')
  })

  it('compares a baseball-cap size when tassels are mentioned', () => {
    const p = { ...product([text('商品编码：12345678\n商品尺寸：55cm-60cm')]), name: '流苏棒球帽' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, size: '55cm-60cm' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.size.status).toBe('match')
  })

  it('reports a different baseball-cap size instead of treating the category as a match', () => {
    const p = { ...product([text('商品编码：12345678\n商品尺寸：50cm-55cm')]), name: '棒球帽' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, size: '55cm-60cm' }] }
    const result = evaluate(p, ref)
    expect(result.findings.find(item => item.ruleId === 'master-size')?.status).toBe('issue')
  })

  it('reads only explicitly labelled product facts, with the original evidence', () => {
    const result = evaluate(product([text('商品编码：MINISO-12345678\n商品材质：100%聚酯纤维\n商品尺寸：180cm*50cm')]), snapshot)
    expect(result.match?.status).toBe('matched')
    expect(result.findings).toEqual([])
    if (result.match?.status !== 'matched') return
    expect(result.match.code.evidence[0]).toMatchObject({ value: 'MINISO-12345678', quote: '商品编码：MINISO-12345678',
      assetId: id('detail-text'), location: 'detail/1.txt · L1' })
  })

  it('accepts adjacent label and value lines or separated columns without fabricating the quote', () => {
    const p = product([text('商品编码\n MINISO-12345678\n商品材质　100%聚酯纤维\n商品尺寸\n 180cm*50cm')])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    expect(result.findings).toEqual([])
    if (result.match?.status !== 'matched') return
    expect(result.match.code.evidence[0]?.quote).toBe('商品编码\n MINISO-12345678')
    expect(result.match.composition.evidence[0]?.quote).toBe('商品材质　100%聚酯纤维')
    expect(result.match.size.evidence[0]?.quote).toBe('商品尺寸\n 180cm*50cm')
  })

  it('does not bind a missing value to the next field label or to a nonadjacent line', () => {
    const p = product([text('商品编码\n商品材质：100%聚酯纤维\n商品货号\n\n12345678')])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('missing-code')
    expect(result.findings.find(item => item.ruleId === 'master-code')?.status).toBe('needs-evidence')
  })

  it('does not use brand introductions, shop/platform text, uncertain text, freeform OCR, or advertising as field evidence', () => {
    const recog = recognition([
      observation('商品编码：12345678', 'shop'), observation('商品编码：12345678', 'uncertain'),
      observation('超值商品 12345678'),
      { kind: 'layout', scope: 'shop', description: '品牌介绍图已跳过检测' },
    ])
    const result = evaluate(product([sourceImage], [recog]), snapshot)
    expect(result.match?.status).toBe('missing-code')
    expect(result.findings.find(item => item.ruleId === 'master-code')?.status).toBe('needs-evidence')
    expect(result.findings.find(item => item.ruleId === 'master-composition')?.status).toBe('needs-evidence')
    expect(result.findings.find(item => item.ruleId === 'master-size')?.status).toBe('needs-evidence')
    expect(result.findings.find(item => item.ruleId === 'master-approval')?.status).toBe('needs-evidence')
  })

  it('ignores the entire image when it is explicitly recorded as a skipped brand introduction', () => {
    const recog = recognition([
      observation('商品编码：12345678'),
      { kind: 'layout', scope: 'shop', description: '品牌介绍图已跳过检测' },
    ])
    const result = evaluate(product([sourceImage], [recog]), snapshot)
    expect(result.match?.status).toBe('missing-code')
  })

  it('keeps image evidence and directs an unmatched code to manual selection', () => {
    const result = evaluate(product([sourceImage], [recognition([observation('商品编码：MINISO-99999999')])]), snapshot)
    expect(result.match?.status).toBe('not-found')
    const code = result.findings.find(item => item.ruleId === 'master-code')
    expect(code).toMatchObject({ status: 'needs-evidence', evidence: { quote: '商品编码：MINISO-99999999', assetId: id('image'),
      location: 'detail/2.png', box: { x: 1, y: 2, width: 50, height: 20 } } })
    expect(code?.summary).toBe('表格里没有找到商品编码 99999999')
    expect(code?.suggestion).toContain('选择')
    expect(result.findings.filter(item => item.ruleId !== 'master-code').map(item => ({
      ruleId: item.ruleId, status: item.status, summary: item.summary,
    }))).toEqual([
      { ruleId: 'master-composition', status: 'needs-evidence', summary: '选定表格商品后才能核对材质' },
      { ruleId: 'master-size', status: 'needs-evidence', summary: '选定表格商品后才能核对尺寸' },
      { ruleId: 'master-approval', status: 'needs-evidence', summary: '选定表格商品后才能核对运营上架' },
    ])
  })

  it('distinguishes a missing code and duplicate workbook rows from an unmatched code', () => {
    const missing = evaluate(product([text('商品材质：100%棉')]), snapshot)
    expect(missing.match?.status).toBe('missing-code')
    expect(missing.findings.find(item => item.ruleId === 'master-code')?.summary).toBe('还没有找到这个商品的编码')
    const duplicate = evaluate(product([text('商品编码：MINISO-12345678')]), {
      ...snapshot, rows: [...snapshot.rows, { ...snapshot.rows[0]!, row: 4 }],
    })
    expect(duplicate.match?.status).toBe('ambiguous-row')
    expect(duplicate.findings.find(item => item.ruleId === 'master-code')?.summary).toBe('表格中有多个相同货号')
    for (const result of [missing, duplicate]) {
      expect(result.findings.find(item => item.ruleId === 'master-composition')?.summary).toBe('选定表格商品后才能核对材质')
      expect(result.findings.find(item => item.ruleId === 'master-size')?.summary).toBe('选定表格商品后才能核对尺寸')
      expect(result.findings.find(item => item.ruleId === 'master-approval')?.summary).toBe('选定表格商品后才能核对运营上架')
    }
  })

  it('keeps each distinct code as related evidence instead of choosing a row', () => {
    const p = product([sourceImage], [recognition([observation('商品编码：12345678'), observation('商品货号：87654321')])])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('ambiguous-code')
    const finding = result.findings.find(item => item.ruleId === 'master-code')
    expect(finding?.evidence.quote).toBe('商品编码：12345678')
    expect(finding?.evidence.related).toMatchObject([{ assetId: id('image'), quote: '商品货号：87654321' }])
  })

  it('requires manual row selection for explicitly contradictory product categories', () => {
    const p = { ...product([text('商品编码：12345678')]), name: '男士皮鞋' }
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, name: '羊毛围巾' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('identity-conflict')
    const code = result.findings.find(item => item.ruleId === 'master-code')
    expect(code?.status).toBe('needs-evidence')
    expect(code?.summary).toContain('男士皮鞋')
    expect(code?.summary).toContain('羊毛围巾')
    expect(code?.evidence.location).toContain('E2')
    const selected = evaluate(p, ref, { selectedRow: 2 })
    expect(selected.match?.status).toBe('matched')
  })

  it('does not guess identity from missing, ambiguous, or accessory category words', () => {
    const examples = [
      ['秋冬新款', '羊毛围巾'], ['鞋帽套装', '羊毛围巾'], ['皮鞋', '秋冬新品'], ['皮鞋', '帽鞋组合'],
      ['鞋带', '羊毛围巾'], ['男鞋', '女士运动鞋'],
    ] as const
    for (const [pageName, workbookName] of examples) {
      const p = { ...product([text('商品编码：12345678')]), name: pageName }
      const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, name: workbookName }] }
      expect(evaluate(p, ref).match?.status, `${pageName} vs ${workbookName}`).toBe('matched')
    }
  })

  it('after manual selection still reports the exact code mismatch and workbook row/value', () => {
    const p = product([text('商品编码：99999999\n商品材质：100%棉\n商品尺寸：60cm*40cm')])
    const result = evaluate(p, snapshot, { selectedRow: 3 })
    expect(result.match?.status).toBe('matched')
    const code = result.findings.find(item => item.ruleId === 'master-code')
    expect(code?.status).toBe('issue')
    expect(code?.summary).toContain('99999999')
    expect(code?.summary).toContain('87654321')
    expect(code?.evidence.location).toContain('C3')
    const approval = result.findings.find(item => item.ruleId === 'master-approval')
    expect(approval).toMatchObject({ status: 'needs-evidence', evidence: { quote: '☐', location: '2026秋冬款 B3' } })
  })

  it('shows workbook material and dimension inconsistencies as issues with both values', () => {
    const p = product([text('商品编码：12345678\n商品材质：100%棉\n商品尺寸：170cm*50cm')])
    const result = evaluate(p, snapshot)
    const composition = result.findings.find(item => item.ruleId === 'master-composition')
    const size = result.findings.find(item => item.ruleId === 'master-size')
    expect(composition?.status).toBe('issue')
    expect(composition?.summary).toContain('100%棉')
    expect(composition?.summary).toContain('100%聚酯纤维')
    expect(composition?.evidence.location).toContain('F2')
    expect(size?.status).toBe('issue')
    expect(size?.summary).toContain('180cm*50cm')
    expect(size?.evidence.location).toContain('J2')
  })

  it('retains a complete multi-part material and requires review against a single-component workbook value', () => {
    const p = product([text('商品编码：12345678\n商品材质：面料100%棉；汗带100%聚酯纤维')])
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, composition: '100%棉' }] }
    const result = evaluate(p, ref)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.composition.status).toBe('uncertain')
    expect(result.match.composition.evidence[0]).toMatchObject({
      value: '面料100%棉；汗带100%聚酯纤维', quote: '商品材质：面料100%棉；汗带100%聚酯纤维',
    })
    expect(result.findings.find(item => item.ruleId === 'master-composition')?.status).toBe('needs-evidence')
  })

  it('compares a single labelled fabric component with the workbook', () => {
    const p = product([text('商品编码：12345678\n商品材质：面料100%聚酯纤维')])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') expect(result.match.composition.status).toBe('match')
  })

  it('does not merge a following explicitly labelled field into the material value', () => {
    const p = product([text('商品编码：12345678\n商品材质：100%棉；商品尺寸：60cm*40cm')])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status !== 'matched') return
    expect(result.match.composition.status).toBe('uncertain')
    expect(result.match.composition.evidence).toEqual([])
  })

  it('compares dimensions independently of fringe annotations while keeping the full original quote', () => {
    for (const line of ['商品尺寸：不含须180cm*50cm', '商品尺寸（不含须）：180cm*50cm', '商品尺寸：180cm*50cm（不含须）',
      '商品尺寸（含须）：180cm*50cm', '商品尺寸：180cm*50cm（含须）']) {
      const p = product([text(`商品编码：12345678\n商品材质：100%聚酯纤维\n${line}`)])
      const result = evaluate(p, snapshot)
      expect(result.match?.status).toBe('matched')
      if (result.match?.status !== 'matched') continue
      expect(result.match.size.status).toBe('match')
      expect(result.match.size.evidence[0]?.quote).toBe(line)
      expect(result.match.size.expected).toBe('180cm*50cm')
    }
  })

  it('compares repeated dimensions regardless of fringe annotations', () => {
    const p = product([text('商品编码：12345678\n商品尺寸：不含须180cm*50cm\n尺寸：180cm*50cm')])
    const result = evaluate(p, snapshot)
    expect(result.match?.status).toBe('matched')
    if (result.match?.status === 'matched') {
      expect(result.match.size.status).toBe('match')
    }
  })

  it('reports missing workbook composition without flagging matching dimensions', () => {
    const p = product([text('商品编码：12345678\n商品材质：100%棉\n商品尺寸：180cm*50cm')])
    const ref = { ...snapshot, rows: [{ ...snapshot.rows[0]!, composition: '/' }] }
    const result = evaluate(p, ref)
    const composition = result.findings.find(item => item.ruleId === 'master-composition')
    expect(composition?.status).toBe('needs-evidence')
    expect(composition?.summary).toContain('表格成分：/')
    const size = result.findings.find(item => item.ruleId === 'master-size')
    expect(size).toBeUndefined()
  })

  it('cites the configured sheet for workbook values and approval', () => {
    const p = product([text('商品编码：99999999\n商品材质：100%棉\n商品尺寸：60cm*40cm')])
    const result = evaluateMasterProduct(p, snapshot, { sheetName: '另一张表', sizeDefaultUnit: 'cm', selectedRow: 3 })
    expect(result.findings.find(item => item.ruleId === 'master-code')?.evidence.location).toContain('另一张表 C3')
    expect(result.findings.find(item => item.ruleId === 'master-approval')?.evidence.location).toBe('另一张表 B3')
  })

  it('reports one unchecked workbook finding when the workbook is unavailable', () => {
    const result = evaluate(product([text('商品编码：12345678')]), undefined)
    expect(result.findings).toEqual([expect.objectContaining({
      ruleId: 'master-source', status: 'unchecked', summary: WORKBOOK_UNBOUND_SUMMARY, suggestion: '',
    })])
    expect(result.match).toBeUndefined()
  })
})
