import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCharacterCatalogCsv, readCharacterCatalog, readCharacterReference } from '../src/character-catalog.ts'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-character-catalog-'))
  await mkdir(path.join(root, 'img', 'costume'), { recursive: true })
  await mkdir(path.join(root, 'img'), { recursive: true })
  await writeFile(path.join(root, 'img', 'costume', 'day.png'), PNG)
  await writeFile(path.join(root, 'img', 'stand.png'), PNG)
  await writeFile(path.join(root, 'img', 'cute.png'), PNG)
  await writeFile(path.join(root, 'img', 'other.png'), PNG)
  const costume = path.join(root, 'skills', 'costume-reference', 'references')
  const standard = path.join(root, 'skills', 'pose-reference-standard', 'references')
  const upper = path.join(root, 'skills', 'pose-reference-upper', 'references')
  const sexy = path.join(root, 'skills', 'pose-reference-sexy', 'references')
  await mkdir(costume, { recursive: true })
  await mkdir(standard, { recursive: true })
  await mkdir(upper, { recursive: true })
  await mkdir(sexy, { recursive: true })
  await writeFile(path.join(costume, 'catalog.csv'), [
    'id,分类,服装名称,标签,英文关键词,图片',
    'day,日常,白衬衫,衬衫,shirt,../../img/costume/day.png',
  ].join('\n'))
  await writeFile(path.join(standard, 'catalog.csv'), [
    'id,体系,分类,姿势编号,姿势名称,角度,图片',
    'stand,全身,站立,P001,正面站立,正面,../../img/stand.png',
  ].join('\n'))
  await writeFile(path.join(upper, 'catalog.csv'), [
    'id,体系,分类,姿势编号,姿势名称,角度,图片',
    'cute,上半身,可爱系,P001,比心,正面,../../img/cute.png',
    'plain,上半身,其他,P002,扶腰,正面,../../img/other.png',
  ].join('\n'))
  await writeFile(path.join(sexy, 'catalog.csv'), 'id,图片\nsecret,../../img/other.png\n')
  return root
}

describe('character catalog', () => {
  it('parses a quoted comma', () => {
    expect(parseCharacterCatalogCsv('id,name\n"a,b",ok\n')).toEqual([['id', 'name'], ['a,b', 'ok']])
  })

  it('reads daily costumes, standard poses, and cute upper poses only', async () => {
    const root = await fixture()
    const catalog = await readCharacterCatalog(root)
    expect(catalog.costumes.map(item => item.id)).toEqual(['day'])
    expect(catalog.standardPoses.map(item => item.name)).toEqual(['正面站立'])
    expect(catalog.upperPoses.map(item => item.id)).toEqual(['cute'])
    const image = await readCharacterReference(root, 'pose-upper', 'cute')
    expect(image.startsWith('data:image/png;base64,')).toBe(true)
    await expect(readCharacterReference(root, 'pose-upper', 'plain')).rejects.toThrow('没有这张参考图')
  })

  it('rejects an image path that leaves the configured directory', async () => {
    const root = await fixture()
    const catalog = path.join(root, 'skills', 'costume-reference', 'references', 'catalog.csv')
    await writeFile(catalog, 'id,分类,服装名称,标签,英文关键词,图片\nout,日常,逃出,标签,en,../../../../outside.png\n')
    await expect(readCharacterCatalog(root)).rejects.toThrow('超出配置目录')
  })
})
