// Prepare an isolated registry candidate and prove launch mappings. No live file is changed.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const gateway = 'D:/hyk_sort/releases/baoluo-gateway-20261031-70ff68a' // sealed policy targets
const sourceGateway = 'D:/hyk_sort/apps/baoluo-console/gateway' // running gateway code and patch source keys
const oldRuntime = 'D:/hyk_sort/releases/baoluo-dsh-runtime-20261031-devddc51111dd3-release'
const runtime = 'D:/hyk_sort/releases/baoluo-dsh-runtime-20261105-deva32cc312912-release'
const registryFile = 'D:/hyk_sort/dsh-lan/state/tenant-deployments.json'
const temporary = 'C:/Users/AILAB/dsh-tmp'
const pending = join(temporary, 'pending-tenant-deployments-a32cc312.json')
const planFile = join(temporary, 'deployment-switch-plan-a32cc312.json')
const probeRoot = join(temporary, 'tenant-registry-probe-a32cc312')
const probeFile = join(probeRoot, 'registry.json')
const probeUser = 'dsh-probe'
const oldProd = 'prod-ddc51111-gateway-70ff68a'
const staleProd = 'prod-eb879521-gateway-70ff68a'
const oldGray = 'canary-model-storage-ddc51111'
const newProd = 'prod-a32cc312-gateway-70ff68a'
const newGray = 'canary-model-storage-a32cc312'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fileDigest = path => digest(readFileSync(path))
const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

for (const path of [pending, planFile, probeRoot]) assert.equal(existsSync(path), false, `refusing to overwrite ${path}`)
const raw = readFileSync(registryFile)
const original = JSON.parse(raw.toString('utf8'))
assert.equal(original.revision, 50, 'registry changed; prepare from the current revision again')
assert.equal(original.defaults.newTenants?.releaseId, staleProd, 'unexpected current default')
const oldCli = join(oldRuntime, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
const cli = join(runtime, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
const prod = original.releases[oldProd]
const gray = original.releases[oldGray]
assert.ok(prod && gray, 'expected current production and canary releases')
assert.ok(samePath(prod.repoRoot, oldRuntime) && samePath(prod.cli, oldCli), 'unexpected production CLI')
assert.equal(prod.sourceCli, undefined, 'unexpected production source CLI')
assert.ok(samePath(gray.sourceCli, oldCli), 'unexpected canary source CLI')
assert.equal(Object.keys(prod.patches).length, 7, 'unexpected production patch count')
assert.equal(Object.keys(gray.patches).length, 7, 'unexpected canary patch count')
assert.equal(original.releases[newProd], undefined, 'new production id already exists')
assert.equal(original.releases[newGray], undefined, 'new canary id already exists')
const originalAssignments = Object.entries(original.assignments)
const count = id => originalAssignments.filter(([, value]) => value.releaseId === id).length
assert.equal(originalAssignments.length, 104, 'unexpected assignment count')
assert.equal(count(oldProd), 102, 'unexpected production count')
assert.equal(count(oldGray), 1, 'unexpected canary count')
assert.equal(count(staleProd), 1, 'unexpected stale production count')
assert.equal(original.assignments.smoke?.releaseId, oldProd, 'smoke no longer uses production')

const candidate = structuredClone(original)
candidate.releases[newProd] = { ...structuredClone(prod), repoRoot: resolve(runtime), cli: resolve(cli), cliSha256: fileDigest(cli) }
candidate.releases[newGray] = { ...structuredClone(gray), sourceCli: resolve(cli) }
const mapping = { [oldProd]: newProd, [staleProd]: newProd, [oldGray]: newGray }
for (const [user, assignment] of Object.entries(candidate.assignments)) {
  const before = original.assignments[user]
  assignment.releaseId = mapping[before.releaseId]
  assert.ok(assignment.releaseId, `unmapped assignment ${user}`)
  assert.deepEqual({ ...assignment, releaseId: before.releaseId }, before)
}
candidate.defaults.newTenants.releaseId = newProd
assert.deepEqual({ ...candidate.defaults.newTenants, releaseId: staleProd }, original.defaults.newTenants)
candidate.revision = original.revision + 1
assert.deepEqual(candidate.policies, original.policies)
assert.deepEqual(candidate.releases[newProd].patches, prod.patches)
assert.deepEqual(candidate.releases[newGray].patches, gray.patches)
assert.equal(candidate.releases[newProd].policyRoot, prod.policyRoot)
assert.equal(candidate.releases[newGray].policyRoot, gray.policyRoot)
assert.equal(candidate.releases[newGray].repoRoot, gray.repoRoot)
assert.equal(candidate.releases[newGray].cli, gray.cli)
assert.equal(candidate.releases[newGray].cliSha256, gray.cliSha256)
for (const [id, release] of Object.entries(original.releases)) assert.deepEqual(candidate.releases[id], release)

// Extract only the bundled resolver section of the gateway code that actually runs, never the runner entrypoint.
const resolverBundle = join(sourceGateway, 'dist/tenant-runner.js')
const bundle = readFileSync(resolverBundle).toString('utf8')
const startMarker = '// src/tenant-deployments.ts'
const endMarker = '// src/tenant-runner.ts'
const start = bundle.indexOf(startMarker)
const end = bundle.indexOf(endMarker, start + startMarker.length)
assert.ok(start >= 0 && end > start, 'bundled resolver section not found')
let resolverSource = bundle.slice(start, end)
const yamlImport = 'import yaml from "js-yaml";'
assert.equal(resolverSource.split(yamlImport).length, 2, 'unexpected bundled yaml import')
const gatewayRequire = createRequire(join(sourceGateway, 'package.json'))
const yamlModule = gatewayRequire.resolve('js-yaml')
resolverSource = resolverSource.replace(yamlImport, `import yaml from ${JSON.stringify(pathToFileURL(yamlModule).href)};`)
resolverSource += '\nexport { validateTenantDeployments, resolveTenantLaunch };\n'
const { validateTenantDeployments, resolveTenantLaunch } = await import(`data:text/javascript;base64,${Buffer.from(resolverSource).toString('base64')}`)
validateTenantDeployments(candidate)
const text = JSON.stringify(candidate, null, 2) + '\n'
writeFileSync(pending, text, { flag: 'wx' })
const basePatches = [
  'bundle/product-pipeline.cordis.yml', 'bundle/product-compliance.cordis.yml', 'tenant.cordis.patch.yml',
  'model-selection-policy.cordis.patch.yml', 'admin-surfaces.cordis.patch.yml',
]
function resolveTwice(file, tenantRoot, user, assignment, role) {
  const home = join(tenantRoot, user)
  const patchNames = [...basePatches.slice(0, 3), `roles/${role}.cordis.patch.yml`, ...basePatches.slice(3)]
  const args = [cli, 'web', ...patchNames.flatMap(name => ['--patch', join(sourceGateway, name)])]
  const input = { deploymentsFile: file, tenantRoot, user, home, args, env: { DSH_HOME: home }, cwd: runtime }
  const first = resolveTenantLaunch(input)
  const second = resolveTenantLaunch({ ...input, ...first })
  assert.ok(isDeepStrictEqual(second, first), 'second resolution differs from the first')
  if (assignment === undefined) {
    assert.ok(first.args === args && first.env === input.env && first.cwd === runtime, 'unassigned launch changed')
    return
  }
  const release = candidate.releases[assignment.releaseId]
  const policy = candidate.policies[assignment.policyRevision]
  assert.ok(release && policy)
  assert.equal(first.deployment.releaseId, assignment.releaseId)
  assert.equal(first.deployment.policyRevision, assignment.policyRevision)
  assert.ok(samePath(first.args[0], release.cli) && samePath(first.cwd, release.repoRoot))
  assert.ok(samePath(first.env.DSH_MODEL_ROUTING_FILE, policy.file))
  assert.ok(samePath(first.env.DSH_QIANWEN_KEY_FILE, policy.keyFile))
  for (const name of patchNames) {
    const source = join(sourceGateway, name)
    const target = Object.entries(release.patches).find(([key]) => samePath(key, source))?.[1]
    assert.ok(target, `patch mapping missing: ${name}`)
    assert.ok(first.args.some(arg => samePath(arg, target.path)), `resolved patch missing: ${name}`)
    assert.equal(fileDigest(target.path), target.sha256, `patch digest mismatch: ${name}`)
  }
}

let existing = 0
let missing = 0
let existingGray = 0
for (const [user, assignment] of Object.entries(candidate.assignments)) {
  const home = join(candidate.tenantRoot, user)
  if (!existsSync(home) || !statSync(home).isDirectory()) { missing += 1; continue }
  resolveTwice(pending, candidate.tenantRoot, user, assignment, 'member')
  existing += 1
  if (assignment.releaseId === newGray) existingGray += 1
}
assert.equal(existingGray, 1, 'the actual canary home is unavailable')
assert.ok(existsSync(join(candidate.tenantRoot, 'smoke')), 'smoke home is unavailable')
resolveTwice(pending, candidate.tenantRoot, 'smoke', candidate.assignments.smoke, 'admin')
assert.ok(existsSync(join(candidate.tenantRoot, 'mzs')), 'mzs home is unavailable')
resolveTwice(pending, candidate.tenantRoot, 'mzs', candidate.assignments.mzs, 'member')

const unassigned = readdirSync(candidate.tenantRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(entry.name)
    && !Object.hasOwn(candidate.assignments, entry.name))
if (unassigned.length === 0) console.log('UNVERIFIED: no existing real unassigned tenant; no live tenant directory was created')
else resolveTwice(pending, candidate.tenantRoot, unassigned[0].name, undefined, 'member')

// Use only a new scratch directory to exercise an unassigned tenant and the default selection.
mkdirSync(probeRoot)
mkdirSync(join(probeRoot, probeUser))
const probe = structuredClone(candidate)
probe.tenantRoot = resolve(probeRoot)
probe.assignments = {}
writeFileSync(probeFile, JSON.stringify(probe, null, 2) + '\n', { flag: 'wx' })
resolveTwice(probeFile, probe.tenantRoot, probeUser, undefined, 'member')
probe.assignments[probeUser] = structuredClone(probe.defaults.newTenants)
writeFileSync(probeFile, JSON.stringify(probe, null, 2) + '\n')
resolveTwice(probeFile, probe.tenantRoot, probeUser, probe.assignments[probeUser], 'member')

const references = [
  'D:/hyk_sort/dsh-lan/config/gateway.config.yaml',
  'D:/hyk_sort/apps/baoluo-console/console/projects.yaml',
  'D:/hyk_sort/dsh-lan/scripts/launch-gateway-9090-models.ps1',
  'D:/hyk_sort/dsh-lan/scripts/run-gateway-repo.cmd',
  resolverBundle,
  yamlModule,
  registryFile,
]
const plan = {
  runtime, gateway, sourceGateway, oldRuntime, registryFile, pendingRegistry: pending,
  expectedRegistryRevision: original.revision, nextRegistryRevision: candidate.revision,
  expectedRegistrySha256: digest(raw), pendingRegistrySha256: digest(Buffer.from(text)),
  candidateCliSha256: fileDigest(cli),
  expectedFiles: Object.fromEntries(references.map(path => [path, fileDigest(path)])),
  migratedReleaseIds: mapping,
  verifiedAssignments: existing, missingAssignmentHomes: missing,
  verifiedGrayAssignments: existingGray, verifiedRealUnassigned: unassigned.length > 0,
  verifiedIsolatedUnassignedAndDefault: true,
}
writeFileSync(planFile, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' })
console.log(`PASS registry candidate: revision ${original.revision} -> ${candidate.revision}; production 102 + mzs; canary 1`)
console.log(`PASS double resolution: ${existing} existing assignments, including smoke, mzs and canary; isolated unassigned and default`)
console.log(`UNVERIFIED: ${missing} assigned tenant homes do not exist; their assignments were statically preserved`)
console.log('PLAN SHA256 ' + fileDigest(planFile))
console.log('RESULT: PASS WITH EXPLICIT COVERAGE LIMITS')
