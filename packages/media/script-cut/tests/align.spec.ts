import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const scripts = resolve('packages/media/script-cut/skill/scripts')
const python = process.env['SCRIPT_CUT_PYTHON'] ?? 'python'
const available = (() => {
  try { execFileSync(python, ['-c', 'import numpy'], { stdio: 'ignore' }); return true } catch { return false }
})()

interface Beat {
  id: number
  text: string
  src: [number, number]
  core: [number, number]
  keys: [string, number][]
  extend?: number
  alt?: unknown[]
}
interface Timing { id: number; t0: number; t1: number; chars: number[] }
interface Stuck { beat: number; word: string; must: boolean; limits: string[]; options: string[] }
interface Result {
  edl: { beats: Beat[] }
  log: { changes: { beat: number; field: string }[]; unresolved: Stuck[] }
  deltas: number[][]
  speeds: number[]
  again: number
}

/** Run align() on an in-memory plan and measure the result with the same formulas render_cut.py uses. */
function align(beats: Beat[], timing: Timing[], sourceSeconds = 200): Result {
  const code = `
import json, sys
from align_keys import align, Plan
edl, vo, dur = json.load(sys.stdin)
new, log = align(edl, vo, dur)
plan = Plan(new, vo, dur)
measured = [plan.deltas(i) for i in range(plan.n)]
_, again = align(new, vo, dur)
print(json.dumps({"edl": new, "log": log, "deltas": [[float(d) for d in m[0]] for m in measured],
                  "speeds": [float(m[1]) for m in measured], "again": len(again["changes"])}, ensure_ascii=False))`
  const input = JSON.stringify([{ beats }, { beats: timing }, sourceSeconds])
  return JSON.parse(execFileSync(python, ['-c', code], { cwd: scripts, input, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })) as Result
}

describe.skipIf(!available)('align_keys', () => {
  it('brings a late keyword onto the voice by borrowing the next cut without cutting cores or reusing material', () => {
    // A keyword at the end of the action core lands 0.72s after the voice; the next sentence starts where this one ends in the source.
    const beats: Beat[] = [
      { id: 1, text: '再看这顶棒球帽', src: [21.15, 23.17], core: [21.35, 22.85], keys: [['棒球帽', 22.82]] },
      { id: 2, text: '瞬间显脸小', src: [23.17, 24.98], core: [23.35, 24.25], keys: [['瞬间', 23.35]] },
    ]
    const timing: Timing[] = [
      { id: 1, t0: 0, t1: 2, chars: [0, 0.15, 0.3, 0.45, 0.93, 1.1, 1.25] },
      { id: 2, t0: 2, t1: 3.8, chars: [2.13, 2.3, 2.5, 2.7, 2.9] },
    ]
    const result = align(beats, timing)
    expect(result.deltas.flat().every(delta => Math.abs(delta) <= 0.4)).toBe(true)
    for (const [i, beat] of result.edl.beats.entries()) {
      expect(beat.src[0]).toBeLessThanOrEqual(beat.core[0])
      expect(beat.src[1]).toBeGreaterThanOrEqual(beat.core[1])
      expect(result.speeds[i]).toBeGreaterThanOrEqual(0.8)
      expect(result.speeds[i]).toBeLessThanOrEqual(1.25)
      expect(Math.abs(beat.extend ?? 0)).toBeLessThanOrEqual(0.8)
    }
    expect(result.edl.beats[0]!.src[1]).toBeLessThanOrEqual(result.edl.beats[1]!.src[0])
    expect(result.edl.beats[1]!.extend).toBeUndefined()
    expect(result.log.changes.length).toBeGreaterThan(0)
    expect(result.log.unresolved).toEqual([])
    expect(result.again).toBe(0)
  })

  it('leaves sentences within tolerance untouched', () => {
    const beats: Beat[] = [{ id: 1, text: '甲乙丙', src: [10, 12], core: [10.2, 11.8], keys: [['乙', 10.6]] }]
    const result = align(beats, [{ id: 1, t0: 0, t1: 2, chars: [0, 0.5, 1] }])
    expect(result.log.changes).toEqual([])
    expect(result.edl.beats).toEqual(beats)
  })

  it('hands an unreachable keyword back with the bound that stopped it, a split and the recorded alternatives', () => {
    const beats: Beat[] = [{ id: 1, text: '甲乙丙丁戊', src: [10, 12], core: [10, 12], keys: [['乙', 11.9]], alt: [[30, 32, '正脸到位']] }]
    const result = align(beats, [{ id: 1, t0: 0, t1: 2, chars: [0, 0.1, 0.5, 1, 1.5] }])
    const [stuck] = result.log.unresolved
    expect(stuck).toMatchObject({ beat: 1, word: '乙', must: true })
    expect(stuck!.limits.some(limit => limit.includes('动作核心'))).toBe(true)
    expect(stuck!.options).toEqual(expect.arrayContaining([expect.stringContaining('拆句：在「甲」和「乙丙丁戊」之间'), '换段：备选 30–32s（正脸到位）', '都不行时在复核结论里写「#1 不修：原因」']))
    expect(result.edl.beats[0]!.src[0]).toBe(10)
  })
})
