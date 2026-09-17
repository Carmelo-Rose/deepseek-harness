import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SourceClassification, SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import type { PreparedArticleSource } from '../src/prepare.ts'
import type { ProductTemplate } from '../src/template.ts'
import { tileRects } from '../src/layouts.ts'
import { detailPageSources, modelSlotColorRanks, nearestAspectRatio, selectModelSlots } from '../src/images.ts'

describe('layout geometry', () => {
  it('centres a short last row for three tiles', () => {
    const rects = tileRects(3, { left: 0, top: 0, width: 100, height: 100 }, 10, 10, 1)
    expect(rects).toHaveLength(3)
    expect(rects[0]?.left).toBe(0)
    expect(rects[2]?.left).toBeGreaterThan(0)
  })
})

describe('detail slot helpers', () => {
  it('picks the nearest closed aspect ratio', () => {
    expect(nearestAspectRatio(790, 1243)).toBe('9:16')
    expect(nearestAspectRatio(790, 1005)).toBe('3:4')
    expect(nearestAspectRatio(800, 800)).toBe('1:1')
  })

  it('allocates colour ranks over the full seven slots', () => {
    const ranks = modelSlotColorRanks(3)
    expect(ranks.get('01')).toBe(0)
    expect(ranks.get('05')).toBe(1)
    expect(ranks.get('08')).toBe(2)
  })

  it('uses the last of four crops as the hero', () => {
    expect(detailPageSources(['a', 'b', 'c', 'd', 'e'])).toEqual({
      hero: 'd',
      grid: ['a', 'b', 'c', 'd'],
    })
  })

  it('narrows paid slots for a targeted retry', () => {
    expect(selectModelSlots(['04']).map(slot => slot[0])).toEqual(['04'])
    expect(selectModelSlots(undefined).map(slot => slot[0])).toEqual(
      ['01', '03', '04', '05', '06', '07', '08'],
    )
  })
})

describe('runImagesBranch composited pages', () => {
  const metric: SourceMetric = {
    lab: [50, 0, 0],
    coverage: 0.5,
    edgeRatio: 0.1,
    box: { left: 0, top: 0, width: 1, height: 1 },
  }

  it('retries unpaid pages and lists them as failed when the template lacks the asset', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-images-composited-'))
    try {
      const master = join(root, 'master.png')
      await sharp({ create: { width: 200, height: 300, channels: 3, background: '#336699' } }).png().toFile(master)
      const skuForeground = await sharp({
        create: { width: 40, height: 40, channels: 3, background: '#222222' },
      }).png().toBuffer()
      const representative = { path: master, metric }
      const classification: SourceClassification = {
        details: [],
        colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }],
        warnings: [],
      }
      const prepared: PreparedArticleSource[] = [{
        source: { path: master, name: 'master.png', stem: 'master', size: 0, mtimeMs: 0, hash: '' },
        master,
        metric,
        foreground: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#333333' } }).png().toBuffer(),
        skuForeground,
      }]
      const template: ProductTemplate = {
        version: 'synthetic-v1',
        supportedRanges: ['images'],
        category: 'hat',
        categoryLabel: '帽子',
        productLock: 'hat',
        framingRule: 'rule',
        negative: 'none',
        looks: [{ id: '0', text: 'look' }],
        modelSlots: {},
        pages: {
          '10': { title: { chinese: '标题', english: 'title' } },
          '11': { title: { chinese: '标题', english: 'title' }, caption: { headline: '说明', english: 'caption', sub: 'sub' } },
        },
        fixedSlots: {},
      }
      const generate = vi.fn(() => {
        throw new Error('product-pipeline: model slot must not run')
      })
      const stagingRoot = join(root, 'staging')
      await mkdir(stagingRoot, { recursive: true })
      const result = await runImagesBranch({
        classification,
        prepared,
        namedDetails: [],
        template,
        templateRoot: root,
        baseName: 'sku-1',
        stagingRoot,
        imageGeneration: { generate },
        attachments: { readImage: vi.fn() },
        signal: new AbortController().signal,
        paidSlotConcurrency: 1,
        onlySlots: [],
      })
      expect(generate).not.toHaveBeenCalled()
      expect(result.records.map(record => record.slot).sort()).toEqual(['10', '11'])
      expect(result.failedSlots.map(failure => failure.slot).sort()).toEqual(['02', '09'])
      expect(result.failedSlots.find(failure => failure.slot === '02')?.reason)
        .toBe('product-pipeline: template is missing fixed page 02')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
