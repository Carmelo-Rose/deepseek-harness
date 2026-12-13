import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

it('runs Git hook jobs without a prompt lease and propagates failures', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-hook-job-'))
  const hook = resolve('.agents/hooks/run-checked-git-hook-job.mjs')
  try {
    const success = spawnSync(process.execPath, [hook, 'pre-commit', 'node -e "process.exit(0)"'], { cwd, encoding: 'utf8' })
    expect(success.status).toBe(0)
    expect(success.stderr).not.toContain('skipped')
    const failure = spawnSync(process.execPath, [hook, 'pre-push', 'node -e "process.exit(7)"'], { cwd, encoding: 'utf8' })
    expect(failure.status).toBe(7)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
