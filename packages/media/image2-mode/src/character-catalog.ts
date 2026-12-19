/**
 * Read-only costume and pose catalogs for the in-workbench character desk.
 * The portrait library is never opened. Image files stay outside this repository.
 * @module @deepseek-ai/dsh-image2-mode/character-catalog
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  Image2CharacterCatalogItem, Image2CharacterCatalogKind, Image2CharacterCatalogValue,
} from './types.ts'

const CATALOGS = {
  costume: {
    directory: path.join('skills', 'costume-reference'),
    name: 2,
    group: 1,
    detail: -1,
    image: 5,
    groupFilter: undefined,
  },
  'pose-standard': {
    directory: path.join('skills', 'pose-reference-standard'),
    name: 4,
    group: 2,
    detail: 5,
    image: 6,
    groupFilter: undefined,
  },
  'pose-upper': {
    directory: path.join('skills', 'pose-reference-upper'),
    name: 4,
    group: 2,
    detail: 5,
    image: 6,
    groupFilter: '可爱系',
  },
} as const

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/**
 * Parse CSV text, including quoted commas.
 * @param text - catalog file contents.
 * @returns data rows, without a header check.
 */
export function parseCharacterCatalogCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? ''
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"'
          index += 1
        } else quoted = false
      } else cell += char
      continue
    }
    if (char === '"') quoted = true
    else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (char !== '\r') cell += char
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter(item => item.some(value => value.trim() !== ''))
}

/**
 * List the three allowed catalogs. An unset root returns empty lists.
 * @param root - absolute directory that contains `skills/`, or unset.
 * @returns costumes, standard poses, and cute upper-body poses.
 */
export async function readCharacterCatalog(root: string | undefined): Promise<Image2CharacterCatalogValue> {
  if (root === undefined || root.trim() === '') {
    return { costumes: [], standardPoses: [], upperPoses: [] }
  }
  const [costumes, standardPoses, upperPoses] = await Promise.all([
    readKind(root, 'costume'),
    readKind(root, 'pose-standard'),
    readKind(root, 'pose-upper'),
  ])
  return { costumes, standardPoses, upperPoses }
}

/**
 * Read one catalog image as a data URL.
 * @param root - absolute catalog directory.
 * @param kind - which allowed catalog owns the id.
 * @param id - catalog row id.
 * @returns a png, jpeg, or webp data URL.
 */
export async function readCharacterReference(
  root: string | undefined,
  kind: Image2CharacterCatalogKind,
  id: string,
): Promise<string> {
  if (root === undefined || root.trim() === '') throw /* plain-error: readCharacterReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('还没有配置人物参考目录')
  const rows = await readRows(root, kind)
  const match = rows.find(row => row.id === id)
  if (match === undefined) throw /* plain-error: readCharacterReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('没有这张参考图')
  const bytes = await readFile(match.imagePath)
  const mediaType = IMAGE_TYPES[path.extname(match.imagePath).toLowerCase()]
  if (mediaType === undefined) throw /* plain-error: readCharacterReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('参考图必须是 png、jpeg 或 webp')
  return `data:${mediaType};base64,${bytes.toString('base64')}`
}

interface CatalogRow extends Image2CharacterCatalogItem {
  readonly imagePath: string
}

async function readKind(root: string, kind: Image2CharacterCatalogKind): Promise<readonly Image2CharacterCatalogItem[]> {
  const rows = await readRows(root, kind)
  return Object.freeze(rows.map(row => Object.freeze({
    id: row.id, name: row.name, group: row.group, detail: row.detail,
  })))
}

async function readRows(root: string, kind: Image2CharacterCatalogKind): Promise<readonly CatalogRow[]> {
  const spec = CATALOGS[kind]
  const skillDir = path.resolve(root, spec.directory)
  const catalogFile = path.resolve(skillDir, 'references', 'catalog.csv')
  assertInside(root, catalogFile)
  const text = await readFile(catalogFile, 'utf8')
  const table = parseCharacterCatalogCsv(text)
  const rows: CatalogRow[] = []
  for (const cells of table.slice(1)) {
    const id = cells[0]?.trim() ?? ''
    const group = cells[spec.group]?.trim() ?? ''
    if (id === '' || id === 'id') continue
    if (spec.groupFilter !== undefined && group !== spec.groupFilter) continue
    const relative = cells[spec.image]?.trim() ?? ''
    // Catalog image paths are written from the skill directory, so `../../img/...` stays inside the root.
    const imagePath = path.resolve(skillDir, relative)
    assertInside(root, imagePath)
    const extension = path.extname(imagePath).toLowerCase()
    if (IMAGE_TYPES[extension] === undefined) continue
    rows.push({
      id,
      name: cells[spec.name]?.trim() || id,
      group,
      detail: spec.detail < 0 ? '' : (cells[spec.detail]?.trim() ?? ''),
      imagePath,
    })
  }
  return rows
}

function assertInside(root: string, target: string): void {
  const base = path.resolve(root)
  const resolved = path.resolve(target)
  const relative = path.relative(base, resolved)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw /* plain-error: assertInside throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('参考图路径超出配置目录')
  }
}
