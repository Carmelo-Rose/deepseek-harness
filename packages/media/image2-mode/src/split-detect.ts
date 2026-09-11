/**
 * Panel detection for collage rasters: a recursive XY-cut over separator bands
 * of constant colour. Pure and dependency-free — the caller supplies a
 * greyscale plane, so this module is exercised from synthetic pixels and never
 * needs an encoder.
 *
 * A generated marketing collage separates its panels with a thin band whose
 * every pixel carries one colour, drawn edge to edge. Brightness alone does not
 * identify that band: a white puffer jacket over a pale storefront is just as
 * bright, and a dark collage separates on black. What does identify it is that
 * the band's line is *flat* — a photographed row of pixels keeps texture even
 * where it is uniformly bright, so standard deviation separates the two where a
 * threshold on the mean cannot.
 * @module @deepseek-ai/dsh-image2-mode/split-detect
 */

import type { Image2PanelBox } from './types.ts'

/**
 * Greatest standard deviation, in 0..255 greyscale levels, at which one line of
 * pixels still reads as a separator rather than as picture. Encoders leave a
 * little noise in a nominally flat band, so the bar is above zero.
 */
const UNIFORM_DEVIATION = 4

/**
 * Greatest difference in mean level between two flat lines of one band. A
 * gutter that runs straight into a flat plate — a blank panel, a solid colour
 * block — is two things, and only this tells them apart: both lines are flat,
 * but they are not the same flat.
 */
const UNIFORM_LEVEL_STEP = 6

/**
 * Thinnest separator band, as a fraction of the axis it crosses. Below this the
 * flat run is an artifact of the picture (a horizon, a table edge) rather than
 * a gutter the author drew.
 */
const MIN_BAND_FRACTION = 0.002

/**
 * Thickest separator band, as a fraction of the axis it crosses. A flat run
 * wider than this is a region of the picture — an overcast sky, a studio
 * backdrop — and cutting there would split one panel in half.
 */
const MAX_BAND_FRACTION = 0.12

/**
 * Smallest panel, as a fraction of the block it was cut out of. Slivers below
 * this are trim left over from a band rather than a panel anybody drew.
 */
const MIN_PANEL_FRACTION = 0.06

/**
 * Recursion limit. Four alternating cuts already describe every layout this
 * feature targets (a column of rows, a grid, one hero beside a stack); deeper
 * nesting is far more likely to be a picture that happens to be flat in places.
 */
const MAX_DEPTH = 4

/**
 * Most panels one image may yield. The cap keeps a pathological detection from
 * committing dozens of attachments at once, and stays under the default
 * `maxImagesPerMessage` admission limit so a successful detection is always
 * storable.
 */
export const IMAGE2_MAX_PANELS = 16

/** A half-open run of consecutive lines, `[start, end)`, along one axis. */
interface LineRun {
  readonly start: number
  readonly end: number
}

/** What one line of pixels reads as: its average level and its texture. */
interface LineStats {
  readonly mean: number
  readonly deviation: number
}

/**
 * Measure one strided pixel line.
 * @param view - the greyscale plane.
 * @param start - byte offset of the first sample.
 * @param step - distance between samples: 1 along a row, the stride down a column.
 * @param count - sample count; always positive, since a zero-extent block never recurses.
 * @returns the line's mean level and standard deviation, in greyscale levels.
 */
function lineStats(view: DataView, start: number, step: number, count: number): LineStats {
  let sum = 0
  let squares = 0
  for (let index = 0; index < count; index++) {
    const value = view.getUint8(start + index * step)
    sum += value
    squares += value * value
  }
  const mean = sum / count
  return { mean, deviation: Math.sqrt(Math.max(0, squares / count - mean * mean)) }
}

/**
 * Group the flat lines of one axis into runs of one colour.
 * @param count - line count along the axis.
 * @param lineAt - measurement of the line at one position.
 * @returns every maximal run of flat lines of one level, in position order.
 */
function uniformRuns(count: number, lineAt: (index: number) => LineStats): LineRun[] {
  const runs: LineRun[] = []
  let start = -1
  let level = 0
  for (let index = 0; index < count; index++) {
    const line = lineAt(index)
    const flat = line.deviation <= UNIFORM_DEVIATION
    if (start !== -1 && flat && Math.abs(line.mean - level) <= UNIFORM_LEVEL_STEP) continue
    if (start !== -1) {
      runs.push({ start, end: index })
      start = -1
    }
    if (flat) {
      start = index
      level = line.mean
    }
  }
  if (start !== -1) runs.push({ start, end: count })
  return runs
}

/**
 * Keep the flat runs whose thickness reads as a drawn separator.
 * @param runs - every flat run along the axis.
 * @param extent - the axis length.
 * @returns the qualifying bands, in position order.
 */
function separatorBands(runs: readonly LineRun[], extent: number): LineRun[] {
  const min = Math.max(1, Math.round(extent * MIN_BAND_FRACTION))
  const max = extent * MAX_BAND_FRACTION
  return runs.filter((run) => {
    const thickness = run.end - run.start
    return thickness >= min && thickness <= max
  })
}

/**
 * The stretches of an axis left over once the bands are removed.
 * @param bands - separator bands in position order.
 * @param extent - the axis length.
 * @returns content stretches wide enough to be panels, in position order.
 */
function contentRuns(bands: readonly LineRun[], extent: number): LineRun[] {
  const runs: LineRun[] = []
  let cursor = 0
  for (const band of bands) {
    if (band.start > cursor) runs.push({ start: cursor, end: band.start })
    cursor = band.end
  }
  if (cursor < extent) runs.push({ start: cursor, end: extent })
  const min = extent * MIN_PANEL_FRACTION
  return runs.filter(run => run.end - run.start >= min)
}

/** One block under examination, in pixels of the detection raster. */
interface Block {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Flat runs of both axes of one block, measured once per recursion level. */
interface BlockRuns {
  readonly rows: LineRun[]
  readonly columns: LineRun[]
}

/**
 * Measure both axes of one block.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block to measure.
 * @returns the flat runs of its rows and of its columns.
 */
function runsOf(view: DataView, stride: number, block: Block): BlockRuns {
  return {
    rows: uniformRuns(block.height, index => lineStats(
      view,
      (block.top + index) * stride + block.left,
      1,
      block.width,
    )),
    columns: uniformRuns(block.width, index => lineStats(
      view,
      block.top * stride + block.left + index,
      stride,
      block.height,
    )),
  }
}

/**
 * True when every line of the block is flat — a blank plate rather than a
 * picture, which is dropped instead of being published as a panel.
 * @param runs - the block's measured runs.
 * @param block - the block the runs belong to.
 * @returns whether the block carries no picture at all.
 */
function isBlank(runs: BlockRuns, block: Block): boolean {
  return runs.rows.length === 1 && runs.rows.every(run => run.start === 0 && run.end === block.height)
}

/**
 * Strip the flat margin a band leaves at the edge of a block, on both axes.
 * A margin is only trimmed while it stays within the separator thickness, so a
 * panel that legitimately opens on a flat expanse keeps it.
 * @param runs - the block's measured runs.
 * @param block - the block to trim.
 * @returns the trimmed block; unchanged when neither axis carries an edge band.
 */
function trim(runs: BlockRuns, block: Block): Block {
  const rows = contentRuns(separatorBands(runs.rows, block.height), block.height)
  const columns = contentRuns(separatorBands(runs.columns, block.width), block.width)
  const top = rows.reduce((edge, run) => Math.min(edge, run.start), block.height)
  const bottom = rows.reduce((edge, run) => Math.max(edge, run.end), 0)
  const left = columns.reduce((edge, run) => Math.min(edge, run.start), block.width)
  const right = columns.reduce((edge, run) => Math.max(edge, run.end), 0)
  if (top >= bottom || left >= right) return block
  if (top === 0 && left === 0 && bottom === block.height && right === block.width) return block
  return {
    left: block.left + left,
    top: block.top + top,
    width: right - left,
    height: bottom - top,
  }
}

/** One axis considered for a cut, with the bands that would perform it. */
interface AxisCut {
  readonly bands: LineRun[]
  readonly thickest: number
}

/**
 * The interior bands of one axis, with the thickness of the strongest.
 * A band touching an edge is a margin, not a cut: it is trimmed, never split on.
 * @param runs - the axis's flat runs.
 * @param extent - the axis length.
 * @returns the interior bands and the thickest one's size (0 when there are none).
 */
function axisCut(runs: readonly LineRun[], extent: number): AxisCut {
  const bands = separatorBands(runs, extent).filter(run => run.start > 0 && run.end < extent)
  return {
    bands,
    thickest: bands.reduce((widest, run) => Math.max(widest, run.end - run.start), 0),
  }
}

/**
 * Cut one block along the axis carrying the stronger separator, then recurse
 * into each piece with the other axis's bands re-measured.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block to cut.
 * @param depth - recursion level; the outermost block is 0.
 * @param panels - accumulator that collects leaves in reading order.
 */
function cut(view: DataView, stride: number, block: Block, depth: number, panels: Block[]): void {
  const runs = runsOf(view, stride, block)
  if (isBlank(runs, block)) return
  const trimmed = trim(runs, block)
  if (depth >= MAX_DEPTH) {
    panels.push(trimmed)
    return
  }
  const measured = trimmed === block ? runs : runsOf(view, stride, trimmed)
  const rows = axisCut(measured.rows, trimmed.height)
  const columns = axisCut(measured.columns, trimmed.width)
  if (rows.thickest === 0 && columns.thickest === 0) {
    panels.push(trimmed)
    return
  }
  const horizontal = columns.thickest >= rows.thickest
  const extent = horizontal ? trimmed.width : trimmed.height
  const pieces = contentRuns(horizontal ? columns.bands : rows.bands, extent)
  for (const piece of pieces) {
    const child = horizontal
      ? { ...trimmed, left: trimmed.left + piece.start, width: piece.end - piece.start }
      : { ...trimmed, top: trimmed.top + piece.start, height: piece.end - piece.start }
    cut(view, stride, child, depth + 1, panels)
  }
}

/**
 * Find the panels of one collage raster.
 * @param grey - one byte per pixel, row-major, at least `width * height` long.
 * @param width - raster width in pixels.
 * @param height - raster height in pixels.
 * @returns panel boxes in reading order, or an empty list when the raster
 * carries no separator the author drew — one picture, a layout too fine to be
 * read confidently, or a plane too short for its declared size. An empty list
 * is the "nothing to split" answer, never an error.
 */
export function detectImage2Panels(
  grey: Uint8Array,
  width: number,
  height: number,
): readonly Image2PanelBox[] {
  if (width < 1 || height < 1 || grey.byteLength < width * height) return []
  const view = new DataView(grey.buffer, grey.byteOffset, grey.byteLength)
  const panels: Block[] = []
  cut(view, width, { left: 0, top: 0, width, height }, 0, panels)
  if (panels.length < 2 || panels.length > IMAGE2_MAX_PANELS) return []
  return Object.freeze(panels.map(panel => Object.freeze({
    left: panel.left,
    top: panel.top,
    width: panel.width,
    height: panel.height,
  })))
}
