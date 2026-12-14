// Run only after the gateway and tenant backends have been stopped externally.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const planFile = 'C:/Users/AILAB/dsh-tmp/deployment-switch-plan-a32cc312.json'
const planHash = '64f6d215575136dea312b9251fc41cc8e07e31bc70b56f48efc1df99128dab9d'
const backup = 'D:/hyk_sort/backups/dsh-release-20261105-a32cc312'
const config = 'D:/hyk_sort/dsh-lan/config/gateway.config.yaml'
const modelEnv = 'D:/hyk_sort/dsh-lan/config/model-control.env'
const registry = 'D:/hyk_sort/dsh-lan/state/tenant-deployments.json'
const tenantRoot = 'D:/hyk_sort/dsh-lan/tenants'
const lockFile = 'D:/hyk_sort/dsh-lan/state/model-policies/.tenant-deployments.lock'
const oldDefaultRelease = 'prod-eb879521-gateway-70ff68a'
const newDefaultRelease = 'prod-a32cc312-gateway-70ff68a'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fileDigest = file => digest(fs.readFileSync(file))
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
const planBytes = fs.readFileSync(planFile)
assert.equal(digest(planBytes), planHash, 'staged plan changed')
const plan = JSON.parse(planBytes.toString('utf8'))
assert.ok(samePath(plan.registryFile, registry), 'unexpected registry path')
assert.equal(plan.expectedRegistryRevision, 50)
assert.equal(plan.nextRegistryRevision, 51)
assert.ok(plan.verifiedAssignments === 28 && plan.verifiedGrayAssignments === 1 && plan.verifiedIsolatedUnassignedAndDefault === true, 'staging verification missing')
assert.equal(plan.missingAssignmentHomes, 76)
assert.ok(samePath(plan.runtime, 'D:/hyk_sort/releases/baoluo-dsh-runtime-20261105-deva32cc312912-release'))
assert.ok(samePath(plan.gateway, 'D:/hyk_sort/releases/baoluo-gateway-20261031-70ff68a'))

// Restrict matching to this deployment's runner, gateway and tenant launchers.
function assertStopped() {
  const currentRegistry = JSON.parse(fs.readFileSync(registry, 'utf8'))
  const paths = new Set([path.join(plan.runtime, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), path.join(plan.oldRuntime, 'node_modules/@deepseek-ai/dsh/lib/bin.js')])
  for (const assignment of Object.values(currentRegistry.assignments)) {
    const release = currentRegistry.releases[assignment.releaseId]
    assert.ok(release && typeof release.cli === 'string', 'assigned release CLI unavailable')
    paths.add(release.cli)
    if (release.sourceCli) paths.add(release.sourceCli)
  }
  const cliPaths = [...paths].map(value => value.replaceAll('\\', '/').toLowerCase())
  const encodedPaths = Buffer.from(JSON.stringify(cliPaths), 'utf8').toString('base64')
  const runnerPath = path.join(plan.sourceGateway, 'dist/tenant-runner.js').replaceAll('\\', '/').toLowerCase()
  const ps = `$ErrorActionPreference='Stop'
$listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in 9090,9091 })
if ($listeners.Count -ne 0) { Write-Output 'PORTS_LISTENING'; exit 12 }
$nodes=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^(node|nodew)\\.exe$' -and $_.ProcessId -ne ${process.pid} })
if (@($nodes | Where-Object { [string]::IsNullOrWhiteSpace($_.CommandLine) }).Count -ne 0) { throw 'node command line unavailable' }
$cliPaths=@(ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPaths}'))))
$related=@($nodes | Where-Object {
  $c=$_.CommandLine.Replace([char]92,[char]47).ToLowerInvariant()
  $gateway=($c.Contains('dist/bin.js') -and $c.Contains('d:/hyk_sort/dsh-lan/config/runtime.env'))
  $runner=$c.Contains('${runnerPath}')
  $cli=@($cliPaths | Where-Object { $c.Contains($_) }).Count -gt 0
  $diagnostic=($c -match '@deepseek-ai/dsh/lib/bin(?:-original)?\\.js' -and $c -match '(^|\\s)web(\\s|$)' -and $c.Contains('d:/hyk_sort/dsh-lan/state/roles-generated/'))
  $gateway -or $runner -or $cli -or $diagnostic
})
$launchers=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^cmd\\.exe$' -and $_.CommandLine -match '(?i)run-gateway-repo|launch-gateway-9090' })
if ($related.Count -ne 0 -or $launchers.Count -ne 0) { foreach ($p in @($related)+@($launchers)) { Write-Output ("PID " + $p.ProcessId) }; Write-Output 'REVIEW_RELATED_PROCESS'; exit 11 }
Write-Output 'STOPPED'`
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  const check = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true })
  if (check.status === 12) throw new Error('9090 or 9091 is still listening; the gateway has not stopped')
  if (check.status === 11) throw new Error(`gateway, assigned tenant or diagnostic process remains; operator must inspect it before switching: ${check.stdout.replace(/\s+/g, ' ')}`)
  assert.equal(check.status, 0, 'cannot confirm gateway and tenant processes stopped')
  assert.ok(check.stdout.trim().endsWith('STOPPED'), 'unexpected stopped-process check output')
}

function verifyInputs() {
  assert.equal(fileDigest(planFile), planHash, 'plan changed')
  const current = fs.readFileSync(registry)
  assert.equal(digest(current), plan.expectedRegistrySha256, 'registry changed')
  assert.equal(JSON.parse(current.toString('utf8')).revision, plan.expectedRegistryRevision, 'registry revision changed')
  for (const [file, expected] of Object.entries(plan.expectedFiles)) assert.equal(fileDigest(file), expected, `deployment input changed: ${file}`)
  const pending = fs.readFileSync(plan.pendingRegistry)
  assert.equal(digest(pending), plan.pendingRegistrySha256, 'pending registry changed')
  assert.equal(JSON.parse(pending.toString('utf8')).revision, plan.nextRegistryRevision, 'candidate revision mismatch')
  assert.equal(fileDigest(path.join(plan.runtime, 'node_modules/@deepseek-ai/dsh/lib/bin.js')), plan.candidateCliSha256, 'candidate CLI changed')
  return pending
}

function verifySeal() {
  const result = spawnSync(process.execPath, [path.join(plan.gateway, 'scripts/verify-management.mjs'), plan.runtime, plan.gateway, config], { encoding: 'utf8', windowsHide: true, cwd: plan.gateway })
  assert.equal(result.status, 0, 'sealed candidate verification failed')
}

function snapshotReports() {
  const result = new Map()
  for (const entry of fs.readdirSync(tenantRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(tenantRoot, entry.name, 'storages/product_compliance.json')
    if (!fs.existsSync(file)) continue
    const data = fs.readFileSync(file)
    try { JSON.parse(data.toString('utf8')) } catch { throw new Error('invalid compliance report JSON') }
    result.set(entry.name, { file, data, sha: digest(data) })
  }
  return result
}

function checkedBackup(source, target) {
  const data = fs.readFileSync(source)
  fs.writeFileSync(target, data, { flag: 'wx' })
  assert.equal(fileDigest(target), digest(data), 'backup digest mismatch')
  assert.equal(fileDigest(source), digest(data), 'source changed during backup')
}

function atomicReplace(file, data) {
  const tmp = `${file}.release-a32cc312.tmp`
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, file)
  assert.equal(fileDigest(file), digest(data), 'published file digest mismatch')
}

assertStopped()
const lockToken = randomUUID()
const lockFd = fs.openSync(lockFile, 'wx', 0o600)
let registryMutationAttempted = false
let backupCreated = false
try {
  fs.writeFileSync(lockFd, lockToken)
  fs.fsyncSync(lockFd)
  assertStopped()
  const pending = verifyInputs()
  verifySeal()
  const { cutover } = await import('file:///C:/Users/AILAB/dsh-tmp/release-media.mjs')
  cutover(plan.runtime, plan.oldRuntime, false)
  const configBytes = fs.readFileSync(config)
  const configText = configBytes.toString('utf8')
  assert.ok(Buffer.from(configText, 'utf8').equals(configBytes), 'config is not round-trip UTF-8')
  const expression = /^([ \t]*repoRoot:[ \t]*)(\S+?)([ \t]*)(\r?)$/gm
  const matches = [...configText.matchAll(expression)]
  assert.equal(matches.length, 1, 'expected one repoRoot')
  assert.ok(samePath(matches[0][2], plan.oldRuntime), 'repoRoot is not the staged old runtime')
  const nextConfig = Buffer.from(configText.replace(expression, (_, prefix, old, trailing, cr) => prefix + plan.runtime.replaceAll('\\', '/') + trailing + cr))
  const envText = fs.readFileSync(modelEnv, 'utf8')
  const envLine = /^DSH_MODEL_DEFAULT_RELEASE=(.*?)(\r?)$/m
  const envMatch = envText.match(envLine)
  assert.ok(envMatch && envMatch[1] === oldDefaultRelease, 'model control default release is not the expected old value')
  const nextEnv = Buffer.from(envText.replace(envLine, (_, _old, cr) => `DSH_MODEL_DEFAULT_RELEASE=${newDefaultRelease}${cr}`))
  assert.equal(fs.existsSync(backup), false, 'backup already exists')
  fs.mkdirSync(backup, { recursive: true })
  backupCreated = true
  const baseFiles = [registry, config, modelEnv, 'D:/hyk_sort/apps/baoluo-console/console/projects.yaml', 'D:/hyk_sort/dsh-lan/scripts/launch-gateway-9090-models.ps1', 'D:/hyk_sort/dsh-lan/scripts/run-gateway-repo.cmd']
  for (const file of baseFiles) checkedBackup(file, path.join(backup, path.basename(file)))
  const reports = snapshotReports()
  for (const [user, report] of reports) {
    const dir = path.join(backup, 'compliance-reports', user)
    fs.mkdirSync(dir, { recursive: true })
    checkedBackup(report.file, path.join(dir, 'product_compliance.json'))
    assert.equal(fileDigest(report.file), report.sha, 'report changed during backup')
  }
  const afterReports = snapshotReports()
  assert.equal(afterReports.size, reports.size, 'report file set changed during backup')
  for (const [user, report] of reports) assert.equal(afterReports.get(user)?.sha, report.sha, 'report set changed during backup')
  assertStopped()
  verifyInputs()
  verifySeal()
  assertStopped()
  registryMutationAttempted = true
  atomicReplace(registry, pending)
  console.log('Registry switched; configuration switch pending.')
  assertStopped()
  assert.equal(fileDigest(config), plan.expectedFiles[config], 'config changed before switch')
  atomicReplace(config, nextConfig)
  atomicReplace(modelEnv, nextEnv)
  console.log(`SWITCH COMPLETE; backup=${backup}; compliance reports=${reports.size}; revision=${plan.nextRegistryRevision}; model default=${newDefaultRelease}. Gateway remains stopped.`)
} catch (error) {
  console.error(`SWITCH FAILED; registry mutation attempted=${registryMutationAttempted}; backup=${backupCreated ? backup : 'not created'}; keep gateway stopped; inspect files and temporary files before recovery.`)
  throw error
} finally {
  fs.closeSync(lockFd)
  if (fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8') === lockToken) fs.unlinkSync(lockFile)
  else console.error('Lock ownership changed; lock was not removed. Inspect it before proceeding.')
}
