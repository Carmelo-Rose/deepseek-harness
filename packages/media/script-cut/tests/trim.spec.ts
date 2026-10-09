import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const python = process.env['SCRIPT_CUT_PYTHON'] ?? 'python'
const probe = spawnSync(python, ['-c', 'import PIL'], { stdio: 'ignore', timeout: 10_000 })

describe.skipIf(probe.status !== 0)('trim_pauses (requires Python and Pillow)', () => {
  it('preserves text output, emits machine probes and records each variant with codec smoke when ffmpeg is available', () => {
    // The Python fixture owns unique temporary source/output directories and waits for each codec child.
    const result = spawnSync(python, [resolve('packages/media/script-cut/tests/trim_pauses_test.py')], {
      encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, timeout: 120_000,
    })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toMatch(/Ran 6 tests/u)
  })
})
