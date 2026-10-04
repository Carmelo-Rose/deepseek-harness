import { describe, expect, it } from 'vitest'
import { parseGrsaiCatalog } from '../src/catalog.ts'
import { nextGrsaiCheck } from '../src/timing.ts'

const row = { name: 'gpt-image-2.5-sunburst', type: 'image', closeModel: true, maintenance: '维护中，模型正在修复' }
const reply = (list: unknown[]) => ({ code: 0, data: { list } })

describe('vendor maintenance announcements', () => {
  it.each([true, 1, '1', 'true'])('accepts the dashboard closed marker %s', (closeModel) => {
    expect(parseGrsaiCatalog(reply([{ ...row, closeModel }]))).toEqual([
      { model: row.name, status: 'maintenance', message: row.maintenance },
    ])
  })
  it.each([false, 0, '0', 'false'])('does not treat the open marker %s as maintenance', (closeModel) => {
    expect(parseGrsaiCatalog(reply([{ ...row, closeModel, maintenance: '' }]))[0]?.status).toBe('available')
  })
  it.each([
    { code: 1, data: { list: [row] } },
    reply([]), reply([{ name: row.name, type: 'image' }]), reply([{ ...row, closeModel: null }]),
    reply([row, row]), reply([{ ...row, type: 'text' }]),
  ])('rejects incomplete or ambiguous announcements', (value) => {
    expect(() => parseGrsaiCatalog(value)).toThrow()
  })
  it('excludes video and text models', () => {
    expect(parseGrsaiCatalog(reply([row, { ...row, name: 'minimax-h3', type: 'video' }]))).toHaveLength(1)
  })
})

describe('service-machine daily checks', () => {
  const times = ['09:00', '13:00', '16:00']
  it.each([
    ['2026-10-04T08:59:59+08:00', '2026-10-04T09:00:00+08:00'],
    ['2026-10-04T09:00:00+08:00', '2026-10-04T13:00:00+08:00'],
    ['2026-10-04T13:00:00+08:00', '2026-10-04T16:00:00+08:00'],
    ['2026-10-04T16:00:00+08:00', '2026-10-05T09:00:00+08:00'],
  ])('places the next check after %s', (now, next) => {
    expect(nextGrsaiCheck(Date.parse(now), 'Asia/Shanghai', times)).toBe(Date.parse(next))
  })
  it('follows the supplied timezone rather than the browser or process timezone', () => {
    expect(nextGrsaiCheck(Date.parse('2026-10-04T00:00:00Z'), 'America/Los_Angeles', times))
      .toBe(Date.parse('2026-10-04T16:00:00Z'))
  })
})
