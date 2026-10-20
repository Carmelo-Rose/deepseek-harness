import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import { listProductTemplates, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const root = fileURLToPath(new URL('../templates/', import.meta.url))

it.each([
  ['hat-fairwhale-v1', 'stable', 7],
  ['scarf-fairwhale-experimental-v1', 'beta', 8],
] as const)('lists %s in its release group with a mandatory blank parameter card', async (id, release, paidCount) => {
  await validateTemplateBundle(join(root, id), id)
  const templates = await listProductTemplates(root)
  expect(templates.find(template => template.workflowId === id)).toMatchObject({
    release, paidCount, supportedRanges: ['images'], parameterPage: { alwaysPresent: true },
    brand: { id: 'mark-fairwhale', zh: '马克华菲' },
  })
  const template = await loadProductTemplate(join(root, id))
  expect(template.detail?.slots).toHaveLength(9)
  const parameters = template.detail?.parameterPage?.artwork
  const page = template.detail?.slots.find(slot => slot[3] === 'parameters')
  if (parameters === undefined || page === undefined) throw new Error('Expected fixed parameter artwork')
  for (const values of [EMPTY_PRODUCT_PARAMETERS, { ...EMPTY_PRODUCT_PARAMETERS, code: 'TEST-FW' }]) {
    const placed = layoutProductParameters(values, page[1], page[2], true, parameters.layout)
    expect(placed.ok).toBe(true)
    if (placed.ok) expect(placed.rows).toHaveLength(5)
  }
  expect(layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, material: '长'.repeat(100) },
    page[1], page[2], true, parameters.layout).ok).toBe(false)
  const record: unknown = JSON.parse(await readFile(join(root, id, 'operator-release.json'), 'utf8'))
  expect(record).toMatchObject({ workflowId: id, channel: release, realPipelineSamplesRerun: false })
})
