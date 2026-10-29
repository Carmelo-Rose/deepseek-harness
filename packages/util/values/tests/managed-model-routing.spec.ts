import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { readManagedModelRoute, readManagedQianwenKey } from '../src/managed-model-routing.ts'

const root = mkdtempSync(join(tmpdir(), 'managed-model-routing-'))
afterEach(() => {
  delete process.env.DSH_MODEL_ROUTING_FILE
  delete process.env.DSH_QIANWEN_KEY_FILE
})

it('leaves independent DSH unchanged without a gateway policy', () => {
  expect(readManagedModelRoute('conversation')).toBeUndefined()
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

it('reads a separate key without including the secret in errors', () => {
  const file = join(root, 'key')
  process.env.DSH_QIANWEN_KEY_FILE = file
  writeFileSync(file, 'sample-private-key\n')
  expect(readManagedQianwenKey()).toBe('sample-private-key')
  rmSync(file)
  expect(() => readManagedQianwenKey()).toThrow('cannot be read')
})
