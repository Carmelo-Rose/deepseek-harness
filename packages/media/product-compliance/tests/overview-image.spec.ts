/** The WeCom image is the wireframe-3 overview, including labels the chat cannot draw. */
import { describe, expect, it } from 'vitest'
import type { ComplianceProductId } from '../src/types.ts'
import type { ComplianceOverview } from '../src/overview.ts'
import { overviewSvg, renderOverviewPng } from '../src/overview-image.ts'

function product(name: string, counts: { fix: number; confirm: number; unchecked: number }, index: number): ComplianceOverview['products'][number] {
  return { productId: `p${index}` as ComplianceProductId, name, ...counts }
}

describe('overview image', () => {
  it('draws the three counts, stacked bars, and priority rows', async () => {
    const overview: ComplianceOverview = {
      fix: 2, confirm: 1, unchecked: 4,
      products: [
        product('帽子&<帽>"A"', { fix: 0, confirm: 0, unchecked: 0 }, 0),
        ...Array.from({ length: 8 }, (_, index) => product(`商品${index}名称很长需要截断显示在图里`, { fix: 1, confirm: 1, unchecked: 1 }, index + 1)),
      ],
      priority: [
        { productId: 'p1' as ComplianceProductId, productName: '商品甲名称很长需要截断', findingId: 'a', kind: 'fix', summary: '发现其他品牌信息并且说明很长需要截断显示在优先处理这一行里面' },
        { productId: 'p1' as ComplianceProductId, productName: '商品甲', findingId: 'b', kind: 'confirm', summary: '需授权' },
        { productId: 'p1' as ComplianceProductId, productName: '商品甲', findingId: 'c', kind: 'unchecked', summary: '未读完' },
      ],
    }
    const svg = overviewSvg(overview)
    expect(svg).toContain('要改')
    expect(svg).toContain('需确认')
    expect(svg).toContain('暂无法判定')
    expect(svg).toContain('另有 1 个商品')
    expect(svg).toContain('未发现问题')
    expect(svg).toContain('&amp;')
    expect(svg).not.toContain('帽子&<帽>')
    const small = overviewSvg({
      fix: 1, confirm: 0, unchecked: 0,
      products: [product('短', { fix: 1, confirm: 0, unchecked: 0 }, 0)],
      priority: [],
    })
    expect(small).not.toContain('另有')
    const emoji = '👨‍👩‍👧‍👦'
    const kept = overviewSvg({
      fix: 0, confirm: 0, unchecked: 0,
      products: [product(`短名${emoji}`, { fix: 0, confirm: 0, unchecked: 0 }, 0)],
      priority: [],
    })
    expect(kept).toContain(emoji)
    const clipped = overviewSvg({
      fix: 0, confirm: 0, unchecked: 0,
      products: [product(`${'名称'.repeat(6)}${emoji}`, { fix: 0, confirm: 0, unchecked: 0 }, 0)],
      priority: [],
    })
    expect(clipped).not.toContain(emoji)
    expect(clipped).not.toContain('\u200d')
    const png = await renderOverviewPng(overview)
    expect(Buffer.from(png.subarray(0, 8)).toString('hex')).toBe('89504e470d0a1a0a')
  })
})
