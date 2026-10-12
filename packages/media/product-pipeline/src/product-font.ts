/**
 * Packaged Source Han Sans CN faces for product-set text.
 *
 * sharp's librsvg build does not apply SVG `@font-face` `src`, so a family
 * name would resolve through host fontconfig. Each render points
 * `FONTCONFIG_FILE` at a configuration whose only directory is the packaged
 * faces under `fonts/`. Host font files are not on that list.
 * @module @deepseek-ai/dsh-product-pipeline/product-font
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

/** CSS family name of the packaged Source Han Sans CN faces. */
export const PRODUCT_FONT_FAMILY = 'Source Han Sans CN'

/** Quoted CSS `font-family` for SVG presentation attributes. */
export const PRODUCT_FONT_STACK = `'${PRODUCT_FONT_FAMILY}'`

const FONT_FILES = [
  'SourceHanSansCN-Light.otf',
  'SourceHanSansCN-Regular.otf',
  'SourceHanSansCN-Medium.otf',
  'SourceHanSansCN-Bold.otf',
] as const

/** Directory of the packaged faces, beside this package whether launched from source or `lib/`. */
const FONTS_DIR = fileURLToPath(new URL('../fonts', import.meta.url))

const packagedFontFiles: readonly string[] = FONT_FILES.map(name => path.join(FONTS_DIR, name))

const FONTCONFIG_DIR = path.join(tmpdir(), 'dsh-product-pipeline-fontconfig')

/** Escape a path placed in the fontconfig XML. */
function xmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * Rasterize an SVG with the packaged Source Han Sans CN faces.
 *
 * Weight 300 selects Light, 400 or `normal` Regular, 500 Medium, and 700 or
 * `bold` Bold. The configuration replaces host font lookup for later librsvg
 * text in this process. A missing face file fails before rasterization.
 * @param svg - SVG document.
 * @param fontPaths - face files. Omission loads the packaged Light, Regular, Medium, and Bold faces.
 * @returns PNG bytes at the SVG pixel size.
 */
export async function renderProductSvg(svg: string | Buffer, fontPaths: readonly string[] = packagedFontFiles): Promise<Buffer> {
  for (const file of fontPaths) {
    if (!existsSync(file)) throw new Error(`product-pipeline: bundled font is missing: ${file}`)
  }
  mkdirSync(FONTCONFIG_DIR, { recursive: true })
  const directories = [...new Set(fontPaths.map(file => path.dirname(file).replaceAll('\\', '/')))]
  const conf = path.join(FONTCONFIG_DIR, 'fonts.conf')
  writeFileSync(conf, [
    '<?xml version="1.0"?>',
    '<fontconfig>',
    ...directories.map(dir => `  <dir>${xmlText(dir)}</dir>`),
    `  <cachedir>${xmlText(FONTCONFIG_DIR.replaceAll('\\', '/'))}</cachedir>`,
    '</fontconfig>',
    '',
  ].join('\n'))
  process.env.FONTCONFIG_FILE = conf
  const source = typeof svg === 'string' ? Buffer.from(svg) : svg
  try {
    return await sharp(source).png().toBuffer()
  } catch (error: unknown) {
    /* v8 ignore next -- sharp rejects invalid SVG with Error */
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`product-pipeline: SVG text render failed: ${reason}`)
  }
}
