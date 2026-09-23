/**
 * Package neutralized pose masters into the committed `.ts` modules that
 * `templates.ts` lists under a template's `baseImages`.
 *
 * One master per output slot. Each source image is padded — never cropped — to
 * the template's aspect ratio with the sampled background color, resized to a
 * fixed width, and re-encoded as JPEG, which drops the C2PA manifest and EXIF a
 * synthesized image carries. Cropping would eat a hem or a fringe, which is
 * exactly the geometry the master exists to pin down, so padding is the only
 * normalization this script performs.
 *
 * Usage:
 *   tsx scripts/author-pose-master.ts --images ../../../.scratch/scarf-masters --out src/client \
 *     --ratio 3:4 --width 864 --constant scarf-fold-pose=SCARF_FOLD_BASE_IMAGE
 *
 * Every `<slug>.jpg` under `--images` becomes `<out>/<slug>.ts` exporting
 * `SCREAMING_SNAKE(<slug>)`, unless a `--constant <slug>=<NAME>` pair renames it.
 * `--description <slug>=<text>` replaces that module's doc comment.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import sharp from 'sharp'

/** Source extensions the packager reads; the emitted master is always JPEG. */
const SOURCE_PATTERN = /\.(?:jpe?g|png|webp)$/iu

/**
 * JPEG quality for the emitted master. 88 at sharp's default 4:2:0 chroma keeps
 * the fringe and the cashmere nap readable while holding each inlined module
 * near 160 KB; 4:4:4 or quality 92 adds ~20-30 KB of client bundle per slot for
 * detail a neutral blank does not carry.
 */
const DEFAULT_QUALITY = 88

/** Corner patch side, in pixels, used to sample the background color. */
const SAMPLE_PATCH = 32

/** One packaged master: the bytes plus the geometry that produced them. */
export interface PackagedMaster {
  readonly data: Buffer
  readonly width: number
  readonly height: number
  /** Where the untouched source landed inside the padded canvas, before the resize. */
  readonly placement: PadGeometry
}

/** The padded canvas and the source's offset inside it. */
export interface PadGeometry {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

/** Parse a `w:h` aspect ratio into its two positive integers. */
export function parseRatio(text: string): readonly [number, number] {
  const parts = text.split(':')
  const width = Number(parts[0])
  const height = Number(parts[1])
  if (parts.length !== 2 || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`author-pose-master: --ratio expects w:h with positive integers, got ${JSON.stringify(text)}`)
  }
  return [width, height]
}

/**
 * Compute the padded canvas that brings one source to the target ratio.
 * The source is always placed whole and centered; the canvas only ever grows.
 * @param source - the source image's pixel size.
 * @param ratio - the target aspect ratio.
 * @returns the canvas size and the source's offset inside it.
 */
export function padGeometry(source: { readonly width: number; readonly height: number }, ratio: readonly [number, number]): PadGeometry {
  const [ratioWidth, ratioHeight] = ratio
  // Compare source.width/source.height against ratioWidth/ratioHeight without dividing.
  const tooNarrow = source.width * ratioHeight < source.height * ratioWidth
  const width = tooNarrow ? Math.ceil(source.height * ratioWidth / ratioHeight) : source.width
  const height = tooNarrow ? source.height : Math.ceil(source.width * ratioHeight / ratioWidth)
  return {
    width,
    height,
    left: Math.floor((width - source.width) / 2),
    top: Math.floor((height - source.height) / 2),
  }
}

/** Format one 0–255 RGB triple as `#rrggbb`. */
function hex(channels: readonly number[]): string {
  return `#${channels.map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`
}

/**
 * Sample the backdrop color from the source's four corners.
 * A studio master's corners are backdrop, so their mean is the color the pad
 * has to match for the seam to disappear.
 * @param image - the source image bytes.
 * @returns the sampled color as `#rrggbb`.
 */
export async function sampleBackground(image: Buffer): Promise<string> {
  const { width, height } = await sharp(image).metadata()
  if (!width || !height) throw new Error('author-pose-master: cannot read source size')
  const side = Math.max(1, Math.min(SAMPLE_PATCH, Math.floor(width / 8), Math.floor(height / 8)))
  const corners = [
    { left: 0, top: 0 },
    { left: width - side, top: 0 },
    { left: 0, top: height - side },
    { left: width - side, top: height - side },
  ]
  const totals = [0, 0, 0]
  for (const corner of corners) {
    const { channels } = await sharp(image).extract({ ...corner, width: side, height: side }).stats()
    for (let index = 0; index < 3; index += 1) {
      totals[index] = (totals[index] as number) + (channels[index]?.mean ?? 0)
    }
  }
  return hex(totals.map(total => total / corners.length))
}

/**
 * Pad one source to the target ratio without resizing or lossy re-encoding.
 * Exported so a test can prove the source survives the pad pixel for pixel.
 * @param image - the source image bytes.
 * @param options - target ratio, and the pad color when it should not be sampled.
 * @returns lossless PNG bytes plus the geometry used.
 */
export async function padMaster(
  image: Buffer,
  options: { readonly ratio: readonly [number, number]; readonly background?: string },
): Promise<{ readonly data: Buffer; readonly placement: PadGeometry }> {
  const { width, height } = await sharp(image).metadata()
  if (!width || !height) throw new Error('author-pose-master: cannot read source size')
  const placement = padGeometry({ width, height }, options.ratio)
  const background = options.background ?? await sampleBackground(image)
  const data = await sharp(image)
    .extend({
      top: placement.top,
      left: placement.left,
      bottom: placement.height - height - placement.top,
      right: placement.width - width - placement.left,
      background,
    })
    .png()
    .toBuffer()
  return { data, placement }
}

/**
 * Pad, resize and re-encode one source into the master that ships.
 * The JPEG round-trip is what drops C2PA and EXIF; `withMetadata` is never
 * called, so nothing is carried across.
 * @param image - the source image bytes.
 * @param options - target ratio, output width, optional pad color and JPEG quality.
 * @returns the master bytes and their final size.
 */
export async function packageMaster(
  image: Buffer,
  options: {
    readonly ratio: readonly [number, number]
    readonly width: number
    readonly background?: string
    readonly quality?: number
  },
): Promise<PackagedMaster> {
  const padded = await padMaster(image, options)
  const [ratioWidth, ratioHeight] = options.ratio
  if (options.width % ratioWidth !== 0) {
    throw new Error(`author-pose-master: --width ${String(options.width)} is not a multiple of the ratio's ${String(ratioWidth)}`)
  }
  const height = options.width * ratioHeight / ratioWidth
  const data = await sharp(padded.data)
    .resize({ width: options.width, height, fit: 'fill' })
    .jpeg({ quality: options.quality ?? DEFAULT_QUALITY })
    .toBuffer()
  return { data, width: options.width, height, placement: padded.placement }
}

/** Derive the exported constant name from a module slug. */
export function constantForSlug(slug: string): string {
  return slug.replaceAll('-', '_').toUpperCase()
}

/**
 * Render one master module exactly as it is committed.
 * @param input - constant name, doc comment, media type and base64 payload.
 * @returns the module source, newline-terminated.
 */
export function renderMasterModule(input: {
  readonly constant: string
  readonly description: string
  readonly mediaType: string
  readonly base64: string
}): string {
  return [
    "import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'",
    '',
    `/** ${input.description} */`,
    `export const ${input.constant} = {`,
    `  mediaType: '${input.mediaType}',`,
    `  data: '${input.base64}',`,
    '} satisfies EncodedImageAttachment',
    '',
  ].join('\n')
}

/** Read one repeatable `--<name> key=value` flag into a map. */
function pairs(name: string, argv: readonly string[]): Map<string, string> {
  const map = new Map<string, string>()
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== `--${name}`) continue
    const raw = argv[index + 1]
    const split = raw === undefined ? -1 : raw.indexOf('=')
    if (raw === undefined || split <= 0) {
      throw new Error(`author-pose-master: --${name} expects <slug>=<value>, got ${JSON.stringify(raw)}`)
    }
    map.set(raw.slice(0, split), raw.slice(split + 1))
  }
  return map
}

/** Read one single-valued flag. */
function flag(name: string, argv: readonly string[]): string | undefined {
  const index = argv.indexOf(`--${name}`)
  return index < 0 ? undefined : argv[index + 1]
}

/** Package every source under `--images` into `--out`. */
async function main(argv: readonly string[]): Promise<void> {
  const images = flag('images', argv)
  const out = flag('out', argv)
  if (images === undefined || out === undefined) {
    throw new Error('author-pose-master: pass --images <dir> --out <dir> [--ratio 3:4] [--width 864] [--background #rrggbb]')
  }
  const ratio = parseRatio(flag('ratio', argv) ?? '3:4')
  const width = Number(flag('width', argv) ?? 864)
  if (!Number.isInteger(width) || width <= 0) throw new Error(`author-pose-master: --width expects a positive integer, got ${String(width)}`)
  const background = flag('background', argv)
  const constants = pairs('constant', argv)
  const descriptions = pairs('description', argv)
  const entries = (await readdir(images, { withFileTypes: true }))
    .filter(entry => entry.isFile() && SOURCE_PATTERN.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
  if (entries.length === 0) throw new Error(`author-pose-master: no image files under ${images}`)
  for (const entry of entries) {
    const slug = entry.name.replace(SOURCE_PATTERN, '')
    const master = await packageMaster(await readFile(path.join(images, entry.name)), {
      ratio,
      width,
      ...background === undefined ? {} : { background },
    })
    const module = renderMasterModule({
      constant: constants.get(slug) ?? constantForSlug(slug),
      description: descriptions.get(slug)
        ?? `Fixed neutral ${slug} master: fold geometry and lighting, without a product pattern or label.`,
      mediaType: 'image/jpeg',
      base64: master.data.toString('base64'),
    })
    const file = path.join(out, `${slug}.ts`)
    await writeFile(file, module)
    console.log(`${file}: ${String(master.width)}x${String(master.height)}, ${String(Math.round(module.length / 1024))} KB module`)
  }
  console.log('wire the constants into IMAGE2_TEMPLATE_IDS / IMAGE2_TEMPLATES.baseImages, then regenerate the prompt snapshot')
}

if (process.argv[1] !== undefined && import.meta.filename === path.resolve(process.argv[1])) {
  await main(process.argv.slice(2))
}
