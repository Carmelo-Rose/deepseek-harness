import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  isManagedQianwenBaseUrl, managedBaseUrl, QIANWEN_BASE_URL, QIANWEN_PLAN_BASE_URL, readManagedKey, readManagedModelRoute,
  readConversationChoices, readManagedConversation, readManagedQianwenKey, readManagedQianwenPlanKey,
} from '../src/managed-model-routing.ts'

const root = mkdtempSync(join(tmpdir(), 'managed-model-routing-'))
afterEach(() => {
  delete process.env.DSH_MODEL_ROUTING_FILE
  delete process.env.DSH_QIANWEN_KEY_FILE
  delete process.env.DSH_QIANWEN_PLAN_KEY_FILE
})

it('leaves independent DSH unchanged without a gateway policy', () => {
  expect(readManagedModelRoute('conversation')).toBeUndefined()
})

it('inherits the published global default but binds the assigned tenant credential', () => {
  const a = { provider: 'qianwen-plan', model: 'a' }
  const b = { provider: 'qianwen-plan', model: 'b' }
  const registry = join(root, 'registry.json')
  const choices = join(root, 'selection.json')
  function snapshot(name: string, conversation: typeof a) {
    const file = join(root, name + '.json')
    const content = JSON.stringify({ version: 1, routes: { conversation } })
    writeFileSync(file, content)
    const planKeyFile = file + '.plan'
    writeFileSync(planKeyFile, name)
    return { file, keyFile: file + '.key', planKeyFile, sha256: createHash('sha256').update(content).digest('hex') }
  }
  writeFileSync(registry, JSON.stringify({
    version: 1, tenantRoot: root, assignments: { alice: { policyRevision: 'tenant' } },
    defaults: { newTenants: { policyRevision: 'global' } },
    policies: { tenant: snapshot('tenant', a), global: snapshot('global', b) },
  }))
  writeFileSync(choices, JSON.stringify({ version: 1, global: [a, b], tenants: { alice: { models: null, defaultModel: null } } }))
  vi.stubEnv('DSH_HOME', join(root, 'alice'))
  vi.stubEnv('DSH_GATEWAY_USER', 'alice')
  vi.stubEnv('DSH_CONVERSATION_SELECTION_FILE', choices)
  vi.stubEnv('DSH_CONVERSATION_DEPLOYMENTS_FILE', registry)
  try {
    const access = readConversationChoices()
    if (!access || access === 'disabled') throw new Error('expected tenant permission')
    expect(access.defaultModel).toEqual(b)
    expect(readManagedConversation(access.defaultModel)).toEqual({ route: b, apiKey: 'tenant' })
    expect(readManagedConversation()).toEqual({ route: a, apiKey: 'tenant' })
  } finally {
    vi.unstubAllEnvs()
  }
})

it('reads the selected slot and fails rather than falling back after policy loss', () => {
  const file = join(root, 'routing.json')
  process.env.DSH_MODEL_ROUTING_FILE = file
  writeFileSync(file, JSON.stringify({ version: 1, routes: { conversation: null, imageToPrompt: { provider: 'qianwen', model: 'qwen3.8-flash' } } }))
  expect(readManagedModelRoute('conversation')).toBeUndefined()
  expect(readManagedModelRoute('imageToPrompt')).toEqual({ provider: 'qianwen', model: 'qwen3.8-flash' })
  expect(() => readManagedModelRoute('productAngle')).toThrow('invalid productAngle route')
  writeFileSync(file, '{')
  expect(() => readManagedModelRoute('imageToPrompt')).toThrow('invalid JSON')
  rmSync(file)
  expect(() => readManagedModelRoute('imageToPrompt')).toThrow('cannot be read')
})

it('reads a Token Plan route and resolves its endpoint and key independently of the platform', () => {
  const policy = join(root, 'plan-routing.json')
  const platformKey = join(root, 'platform-key')
  const planKey = join(root, 'plan-key')
  process.env.DSH_MODEL_ROUTING_FILE = policy
  process.env.DSH_QIANWEN_KEY_FILE = platformKey
  process.env.DSH_QIANWEN_PLAN_KEY_FILE = planKey
  writeFileSync(policy, JSON.stringify({ version: 1, routes: {
    conversation: { provider: 'qianwen-plan', model: 'qwen3.8-max' },
    imageToPrompt: { provider: 'qianwen', model: 'qwen3.8-omni-flash' },
    dewuJudge: { provider: 'elsewhere', model: 'x' },
  } }))
  writeFileSync(platformKey, 'platform-private-key')
  writeFileSync(planKey, 'plan-private-key\n')
  const plan = readManagedModelRoute('conversation')!
  const platform = readManagedModelRoute('imageToPrompt')!
  expect(plan).toEqual({ provider: 'qianwen-plan', model: 'qwen3.8-max' })
  expect(managedBaseUrl(plan)).toBe(QIANWEN_PLAN_BASE_URL)
  expect(readManagedKey(plan)).toBe('plan-private-key')
  expect(managedBaseUrl(platform)).toBe(QIANWEN_BASE_URL)
  expect(readManagedKey(platform)).toBe('platform-private-key')
  expect(() => readManagedModelRoute('dewuJudge')).toThrow('invalid dewuJudge route')
  rmSync(planKey)
  expect(() => readManagedQianwenPlanKey()).toThrow('Plan API key cannot be read')
  expect(readManagedQianwenKey()).toBe('platform-private-key')
})

it('treats both Qianwen endpoints as managed regardless of a trailing slash', () => {
  expect(isManagedQianwenBaseUrl(QIANWEN_BASE_URL)).toBe(true)
  expect(isManagedQianwenBaseUrl(`${QIANWEN_PLAN_BASE_URL}/`)).toBe(true)
  expect(isManagedQianwenBaseUrl('https://api.deepseek.com')).toBe(false)
})

it('reads a separate key without including the secret in errors', () => {
  const file = join(root, 'key')
  process.env.DSH_QIANWEN_KEY_FILE = file
  writeFileSync(file, 'sample-private-key\n')
  expect(readManagedQianwenKey()).toBe('sample-private-key')
  rmSync(file)
  expect(() => readManagedQianwenKey()).toThrow('cannot be read')
})
