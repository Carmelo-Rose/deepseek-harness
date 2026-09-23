/**
 * Generate `docs/entitlement-catalog.json`: every declared entitlement key, the
 * values it ranges over, and the display text an operator-facing surface needs
 * to render it. `--check` verifies the committed artifact.
 *
 * WHY A GENERATED ARTIFACT. The gateway admin console has to offer a checkbox
 * per permitted value, and a free-text field is not an option: a misspelled
 * model name is not a narrower entitlement, it is a tenant backend that refuses
 * to start (`resolveRolePatches` in gateway/src/supervisor.ts fails loud on an
 * unknown role, and `verify-entitlement-keys` fails loud on an unknown key).
 * The console therefore needs the legal value set as data, and the gateway is
 * deliberately outside the pnpm workspace, so it cannot import the consumers.
 *
 * WHERE EACH PART COMES FROM. Keys are the static declaration-merging scan
 * `verify-entitlement-keys` already owns — the one authority on which keys are
 * legal. Values are the vocabulary constants the consumers pass to
 * `entitlementPolicy.declare()`, imported directly rather than harvested by
 * booting the plugins: `Image2ModeService` injects `storageDomain`, `sessions`,
 * `imageGeneration` and `attachments`, so a runtime harvest would stand up the
 * whole host to read four frozen arrays. Display text lives in
 * {@link KEY_METADATA} here, the same way `gen-tool-catalog.ts` carries its own
 * prose: the consumer packages describe capabilities, not console layout.
 *
 * WHAT STOPS IT DRIFTING. {@link findCatalogKeyDrift} compares this file's
 * metadata against the declared key set in both directions, so a consumer that
 * adds a key without adding an entry here fails the gate rather than silently
 * costing the console a configurable axis.
 * @module scripts/gen-entitlement-catalog
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  IMAGE2_HD_SIZES, IMAGE2_MODEL_CHOICES, IMAGE2_REFERENCE_MODEL_CHOICES, IMAGE2_VARIANT_COUNTS,
} from '../packages/media/image2-mode/src/types.ts'
import { GENERATE_IMAGE_ROUTE } from '../packages/media/tool-generate-image/src/index.ts'
import { collectDeclaredEntitlementKeys } from './verify-entitlement-keys.ts'

const root = resolve(import.meta.dirname, '..')

/** Committed artifact this generator owns. */
const OUT = 'docs/entitlement-catalog.json'

/** How a key is grouped and labelled wherever it is offered for configuration. */
interface KeyMetadata {
  /** Stable grouping id, for a console that renders keys in sections. */
  readonly group: string
  /** Group label, English. */
  readonly groupName: string
  /** Group label, Chinese. */
  readonly groupNameZh: string
  /** Stable id of the feature that declares the key. */
  readonly module: string
  /** Module label, English. */
  readonly moduleName: string
  /** Module label, Chinese. */
  readonly moduleNameZh: string
  /** What this particular key narrows, English. */
  readonly axisName: string
  /** What this particular key narrows, Chinese. */
  readonly axisNameZh: string
}

/** The values one key ranges over, in the consumer's own display order. */
type Vocabulary = readonly (string | number)[]

/**
 * Display text per entitlement key. Hand-maintained, and checked against the
 * declared key set in both directions by {@link findCatalogKeyDrift}: adding a
 * key to a consumer without adding it here fails the gate.
 */
const KEY_METADATA: Readonly<Record<string, KeyMetadata>> = {
  'generateImage.images': {
    group: 'media',
    groupName: 'Media',
    groupNameZh: '媒体',
    module: 'generateImage',
    moduleName: 'generate_image tool',
    moduleNameZh: 'generate_image 工具',
    axisName: 'Usage routes',
    axisNameZh: '计量通道',
  },
  'image2.hdSize': {
    group: 'media',
    groupName: 'Media',
    groupNameZh: '媒体',
    module: 'image2',
    moduleName: 'Image workbench',
    moduleNameZh: '图片工作台',
    axisName: 'HD sizes',
    axisNameZh: '高清尺寸',
  },
  'image2.model': {
    group: 'media',
    groupName: 'Media',
    groupNameZh: '媒体',
    module: 'image2',
    moduleName: 'Image workbench',
    moduleNameZh: '图片工作台',
    axisName: 'Models',
    axisNameZh: '可用模型',
  },
  'image2.referenceModel': {
    group: 'media',
    groupName: 'Media',
    groupNameZh: '媒体',
    module: 'image2',
    moduleName: 'Image workbench',
    moduleNameZh: '图片工作台',
    axisName: 'Reference models',
    axisNameZh: '参考模型',
  },
  'image2.variants': {
    group: 'media',
    groupName: 'Media',
    groupNameZh: '媒体',
    module: 'image2',
    moduleName: 'Image workbench',
    moduleNameZh: '图片工作台',
    axisName: 'Variant counts',
    axisNameZh: '出图张数',
  },
}

/**
 * The vocabulary each key ranges over, as the consumer passes it to
 * `declare()`. Imported rather than restated so a widened model list cannot
 * reach the product without reaching this catalog in the same commit.
 */
const KEY_VOCABULARIES: Readonly<Record<string, Vocabulary>> = {
  'generateImage.images': GENERATE_IMAGE_ROUTE,
  'image2.hdSize': IMAGE2_HD_SIZES,
  'image2.model': IMAGE2_MODEL_CHOICES,
  'image2.referenceModel': IMAGE2_REFERENCE_MODEL_CHOICES,
  'image2.variants': IMAGE2_VARIANT_COUNTS,
}

/** One catalog row: a key, what it narrows, and what it may be narrowed to. */
export interface EntitlementCatalogEntry extends KeyMetadata {
  /** The declared entitlement key. */
  readonly key: string
  /** Whether the values are strings or numbers, so a form can render the right control. */
  readonly valueKind: 'string' | 'number'
  /** Every value the consumer offers, in its display order. */
  readonly values: Vocabulary
}

/** Keys the catalog and the declarations disagree about. */
export interface CatalogKeyDrift {
  /** Declared by a consumer but absent from {@link KEY_METADATA}. */
  readonly undocumented: string[]
  /** Present in {@link KEY_METADATA} but no longer declared anywhere. */
  readonly stale: string[]
}

/**
 * Compare the declared key set against the documented one, both ways.
 * @param declared - keys collected from declaration merging.
 * @param documented - keys this generator carries metadata for.
 * @returns the difference in each direction; both empty when they agree.
 */
export function findCatalogKeyDrift(
  declared: ReadonlySet<string>,
  documented: readonly string[],
): CatalogKeyDrift {
  const known = new Set(documented)
  return {
    undocumented: [...declared].filter(key => !known.has(key)).sort(),
    stale: documented.filter(key => !declared.has(key)).sort(),
  }
}

/**
 * Turn drift into the message an author needs to fix it.
 * @param drift - the difference reported by {@link findCatalogKeyDrift}.
 * @returns one line per problem; empty when there is no drift.
 */
export function describeCatalogKeyDrift(drift: CatalogKeyDrift): string[] {
  const lines: string[] = []
  for (const key of drift.undocumented) {
    lines.push(
      `  "${key}" is declared by a consumer but has no KEY_METADATA entry in scripts/gen-entitlement-catalog.ts,`
      + ' so no operator surface can offer it. Add its group, module, axis labels and vocabulary there.',
    )
  }
  for (const key of drift.stale) {
    lines.push(
      `  "${key}" has a KEY_METADATA entry but no consumer declares it any more.`
      + ' Remove it from scripts/gen-entitlement-catalog.ts.',
    )
  }
  return lines
}

/**
 * Whether a vocabulary is numeric, refusing a mixed one rather than guessing.
 * @param key - the key being described, for the failure message.
 * @param values - the vocabulary.
 * @returns the single kind every value shares.
 * @throws when the vocabulary is empty or mixes strings and numbers.
 */
function valueKindOf(key: string, values: Vocabulary): 'string' | 'number' {
  if (values.length === 0) throw new Error(`gen-entitlement-catalog: "${key}" declares an empty vocabulary`)
  const kinds = new Set(values.map(value => typeof value))
  if (kinds.size !== 1) {
    throw new Error(`gen-entitlement-catalog: "${key}" mixes value types; a form cannot render one control for it`)
  }
  const [kind] = kinds
  if (kind !== 'string' && kind !== 'number') {
    throw new Error(`gen-entitlement-catalog: "${key}" declares ${String(kind)} values, which the catalog cannot carry`)
  }
  return kind
}

/**
 * Build one catalog row per documented key, sorted by key.
 * @param metadata - display text per key.
 * @param vocabularies - values per key.
 * @returns the rows, in a stable order.
 * @throws when a documented key has no vocabulary.
 */
export function buildEntitlementCatalog(
  metadata: Readonly<Record<string, KeyMetadata>> = KEY_METADATA,
  vocabularies: Readonly<Record<string, Vocabulary>> = KEY_VOCABULARIES,
): EntitlementCatalogEntry[] {
  return Object.keys(metadata).sort().map((key) => {
    const values = vocabularies[key]
    const entry = metadata[key]
    if (values === undefined || entry === undefined) {
      throw new Error(`gen-entitlement-catalog: "${key}" has metadata but no vocabulary`)
    }
    return { key, ...entry, valueKind: valueKindOf(key, values), values }
  })
}

/**
 * Render the committed artifact.
 * @param entries - the catalog rows.
 * @returns the exact file content, trailing newline included.
 */
export function renderEntitlementCatalog(entries: readonly EntitlementCatalogEntry[]): string {
  return `${JSON.stringify({
    $generatedBy: 'scripts/gen-entitlement-catalog.ts',
    $doNotEdit: 'Run `pnpm run gen-entitlement-catalog`; verified by `pnpm run verify-entitlement-catalog`.',
    keys: entries,
  }, undefined, 2)}\n`
}

/** CLI entry: default writes the catalog, `--check` fails if the committed copy is stale. */
function main(): void {
  const declared = collectDeclaredEntitlementKeys(root)
  const drift = findCatalogKeyDrift(declared, Object.keys(KEY_METADATA))
  const problems = describeCatalogKeyDrift(drift)
  if (problems.length > 0) {
    process.stderr.write(`gen-entitlement-catalog: the catalog and the declared entitlement keys disagree:\n${problems.join('\n')}\n`)
    process.exitCode = 1
    return
  }

  const output = renderEntitlementCatalog(buildEntitlementCatalog())
  const target = resolve(root, OUT)
  if (process.argv.includes('--check')) {
    let current = ''
    try { current = readFileSync(target, 'utf8') } catch { /* missing is stale */ }
    if (current !== output) {
      process.stderr.write(`gen-entitlement-catalog: ${OUT} is stale; run pnpm run gen-entitlement-catalog\n`)
      process.exitCode = 1
      return
    }
    process.stdout.write(`gen-entitlement-catalog: ${OUT} is up to date.\n`)
    return
  }
  writeFileSync(target, output)
  process.stdout.write(`gen-entitlement-catalog: wrote ${OUT} (${String(declared.size)} key(s)).\n`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
