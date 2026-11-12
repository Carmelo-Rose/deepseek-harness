import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const scripts = resolve('packages/media/script-cut/skill/scripts')
const python = process.env['SCRIPT_CUT_PYTHON'] ?? 'python'
const available = (() => {
  try { execFileSync(python, ['-c', 'pass'], { stdio: 'ignore' }); return true } catch { return false }
})()

interface DurationCase {
  /** Last beat end time written into vo_timing.json (logical timeline). */
  t1: number
  /** ffprobe duration of vo.mp3 when mp3 encoding pads past the logical end. */
  container: number
  /** render_cut total out end: round(t1 * FPS) / FPS with no trailing extend. */
  framed: number
  /** Old selfcheck: abs(ref - container) <= 1.5/FPS. */
  oldPass: boolean
  /** New selfcheck: abs(ref - framed) <= 1.5/FPS. */
  newPass: boolean
}

/** Evaluate frame_seconds and the selfcheck duration rule against a reproduction case. */
function evaluate(t1: number, container: number): DurationCase {
  const code = `
import json, sys
from common import FPS, frame_seconds
t1, container = json.load(sys.stdin)
framed = frame_seconds(t1)
tol = 1.5 / FPS
# render_cut last out end with extend[-1] == 0
ref = round(t1 * FPS) / FPS
print(json.dumps({
  "t1": t1, "container": container, "framed": framed,
  "oldPass": abs(ref - container) <= tol,
  "newPass": abs(ref - framed) <= tol,
}))`
  return JSON.parse(execFileSync(python, ['-c', code], {
    cwd: scripts, input: JSON.stringify([t1, container]), encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  })) as DurationCase
}

describe.skipIf(!available)('vo duration frame alignment', () => {
  it('reproduces the padded-mp3 mismatch and passes once duration uses the frame grid', () => {
    // Issue #55 / PR #38: reference cut at 8.30s, vo.mp3 container displays as 8.35s and exceeds 1.5/FPS.
    const result = evaluate(8.316, 8.352)
    expect(result.framed).toBeCloseTo(8.3, 10)
    expect(result.oldPass).toBe(false)
    expect(result.newPass).toBe(true)
    expect(result.framed).toBe(roundFrames(result.t1))
  })

  it('keeps an already frame-aligned end unchanged', () => {
    const result = evaluate(8.3, 8.3)
    expect(result.framed).toBeCloseTo(8.3, 10)
    expect(result.oldPass).toBe(true)
    expect(result.newPass).toBe(true)
  })
})

function roundFrames(t: number, fps = 30): number {
  return Math.round(t * fps) / fps
}
