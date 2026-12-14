/** Commit a single approved repoRoot replacement, leaving gateway restart to the operator. */
import { deepStrictEqual, ok } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, constants, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { isAbsolute, join, resolve } from 'node:path'
import { cutover } from './release-media.mjs'

export function rewrite(input, target, parse) {
  const config = parse(input)
  const live = config.harness.repoRoot
  ok(isAbsolute(live) && isAbsolute(target) && resolve(live) !== resolve(target))
  const json = input.trimStart().startsWith('{')
  const pattern = json ? /("repoRoot"\s*:\s*)("(?:\\.|[^"\\])*")/g : /^([ \t]*repoRoot:[ \t]*)(\S+)(?=[ \t]*\r?$)/gm
  const matches = [...input.matchAll(pattern)]
  ok(matches.length === 1, 'Expected exactly one repoRoot')
  const old = matches[0][2]
  ok((json ? JSON.parse(old) : old) === live, 'Ambiguous repoRoot')
  const path = resolve(target).replaceAll('\\', '/')
  const next = input.replace(pattern, (_, key) => key + (json ? JSON.stringify(path) : path))
  config.harness.repoRoot = path
  deepStrictEqual(parse(next), config)
  return { next, live }
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) {
  const [file, target, policy, mode] = process.argv.slice(2)
  ok(['cutover','rollback'].includes(mode) && isAbsolute(policy))
  ok(!existsSync(resolve(file, '../../state/tenant-deployments.json')), 'Use registry workflow')
  const yaml = createRequire(join(policy, 'package.json'))('js-yaml')
  const original = readFileSync(file)
  const input = original.toString('utf8')
  ok(original.equals(Buffer.from(input)))
  const { next, live } = rewrite(input, target, yaml.load)
  const verify = config => execFileSync(process.execPath,
    [join(policy, 'scripts/verify-management.mjs'), target, policy, config], { cwd:policy, stdio:'inherit' })
  cutover(target, live, mode === 'rollback')
  verify(file)
  const suffix = randomUUID()
  const backup = file + '.before-' + suffix
  const temp = file + '.stage-' + suffix
  copyFileSync(file, backup, constants.COPYFILE_EXCL)
  console.log('Backup:', backup)
  writeFileSync(temp, next, { flag:'wx' })
  try {
    verify(temp)
    ok(readFileSync(temp, 'utf8') === next && original.equals(readFileSync(file)) && original.equals(readFileSync(backup)), 'Concurrent configuration change')
    renameSync(temp, file)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
  ok(readFileSync(file, 'utf8') === next)
  verify(file)
  console.log('Switched', live, '=>', target, 'Gateway restart required.')
}
