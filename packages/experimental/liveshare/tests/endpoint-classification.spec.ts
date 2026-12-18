/**
 * Runtime cases for the viewer endpoint classification.
 *
 * The Host derives `POLICY_DECIDED_ACTIONS` from this table and checks it against the policy roles at
 * runtime; these cases pin the diagnostics it reports when the derived action set drifts.
 */
import { describe, expect, it } from 'vitest'
import { VIEWER_ENDPOINT_CLASSES, assertSameViewerActions, readerPolicyEndpoints } from '../src/endpoint-classification.ts'

/** The table's keys, used as the expected set in the runtime cases. */
const CLASSIFIED = Object.keys(VIEWER_ENDPOINT_CLASSES)

describe('viewer endpoint classification', () => {
  it.each([
    'image2/cancel', 'image2/characterCatalog', 'image2/characterGenerate', 'image2/characterReference',
    'image2/delete', 'image2/deleteTemplate', 'image2/detectPanels',
    'image2/generate', 'image2/list', 'image2/listTemplates', 'image2/modelStatus',
    'image2/regenerate', 'image2/renameTemplate', 'image2/retrySlot', 'image2/saveTemplate',
    'image2/setFavorite', 'image2/setTemplateOrder', 'image2/splitPanels',
    'videoGeneration/cancel', 'videoGeneration/generate', 'videoGeneration/models', 'videoGeneration/remake',
    'workspace/adoptManaged', 'workspace/createManaged', 'workspace/listManagedCandidates',
    'workspace/moveSession', 'workspace/ungroupSession',
    'uiActionLog/record',
  ] as const)('keeps %s restricted to the owner and out of reader policy roles', (endpoint) => {
    expect(VIEWER_ENDPOINT_CLASSES[endpoint]).toBe('owner-only')
    expect(readerPolicyEndpoints(VIEWER_ENDPOINT_CLASSES)).not.toContain(endpoint)
  })

  it('reports the endpoint a classification is missing', () => {
    const incomplete = Object.fromEntries(
      Object.entries(VIEWER_ENDPOINT_CLASSES).filter(([endpoint]) => endpoint !== 'session/prompt'),
    )
    expect(() => { assertSameViewerActions(Object.keys(incomplete), CLASSIFIED, 'VIEWER_ENDPOINT_CLASSES') })
      .toThrow('liveshare: VIEWER_ENDPOINT_CLASSES must name exactly the same actions; '
        + 'missing ["session/prompt"]; unexpected []')
  })

  it('reports the endpoint a classification adds beyond the expected set', () => {
    const extra = { ...VIEWER_ENDPOINT_CLASSES, 'newPlugin/endpoint': 'plugin-offered' }
    expect(() => { assertSameViewerActions(Object.keys(extra), CLASSIFIED, 'VIEWER_ENDPOINT_CLASSES') })
      .toThrow('liveshare: VIEWER_ENDPOINT_CLASSES must name exactly the same actions; '
        + 'missing []; unexpected ["newPlugin/endpoint"]')
  })
})

describe('owner-only namespaces', () => {
  it('classifies every permission preset endpoint, read or write, as owner-only', () => {
    const presets = Object.entries(VIEWER_ENDPOINT_CLASSES)
      .filter(([endpoint]) => endpoint.startsWith('permissionPresets/'))
    // A preset write changes the source Session's sandbox and approval, so a new endpoint classified as
    // reader-* here would hand a reader the reach `/permission` is refused for. The Client face's
    // `satisfies` declaration proves a new endpoint has a row; this case proves the row stays owner-only.
    expect(presets).not.toHaveLength(0)
    for (const [endpoint, classOf] of presets) expect(classOf, endpoint).toBe('owner-only')
  })
})
