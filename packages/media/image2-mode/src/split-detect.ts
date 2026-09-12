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
 *
 * Plenty of collages draw no such band at all, or draw one a single pixel wide
 * that survives neither the encoder nor a reduction — no flatness test holds on
 * to those. What they still do is change the entire line at once where one
 * panel ends and the next begins, and nothing inside a photograph does that: a
 * horizon or a doorframe changes a stretch of the line, never all of it. So a
 * block no band crosses is cut a second way, on that coverage.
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
 * Per-pixel difference, in greyscale levels, at which one position on a line
 * counts as having changed picture. Well above the few levels encoding noise
 * moves a pixel by, well below the step a panel edge makes.
 */
const SEAM_STEP = 12

/**
 * Share of a line that must change picture at once for that line to seed a
 * seam. This is the measurement that tells a drawn panel edge from anything a
 * photograph does on its own: a horizon, a table edge or a doorframe changes a
 * stretch of the line, while a panel edge changes all of it.
 */
const SEAM_COVERAGE = 0.7

/**
 * Share of a line that keeps it inside a seam already seeded beside it. A
 * gutter one pixel wide reads as two or three lines of change — the ramp in,
 * the gutter itself, the ramp out — and the outer ones are weaker than the
 * seed.
 */
const SEAM_EDGE_COVERAGE = 0.5

/**
 * Mean difference, in greyscale levels, a seeding line must carry. Coverage
 * alone would seed on a whole line that shifts by a hair — a vignette, a
 * gradient — which is a change of exposure rather than a change of panel.
 */
const SEAM_LEVEL = 24

/**
 * Thickest seam, as a fraction of the axis it crosses. A drawn edge resolves
 * in a few pixels whatever the picture; a wide stretch of continuous change is
 * a picture dissolving into another, which is not a boundary to cut on.
 */
const MAX_SEAM_FRACTION = 0.04

/**
 * Share of a band's two flanking lines that must carry different picture for
 * the band to read as a separator at all. A gutter has one panel on one side
 * and another panel on the other; a flat run inside a single photograph — the
 * pale strip where an overcast sky loses its last texture — has the same sky
 * above it and below it, and cutting there halves a panel.
 */
const SEPARATION_COVERAGE = 0.5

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

/** How far two lines of pixels differ, and over how much of their length. */
interface SeamStats {
  /** Mean absolute difference between the two lines, in greyscale levels. */
  readonly mean: number
  /** Share of the line whose own difference clears {@link SEAM_STEP}. */
  readonly coverage: number
}

/** The reading of a line that has nothing before it to differ from. */
const NO_SEAM: SeamStats = { mean: 0, coverage: 0 }

/**
 * Measure one strided pixel line against another.
 * @param view - the greyscale plane.
 * @param first - byte offset of the earlier line's first sample.
 * @param gap - byte distance from a sample to its counterpart on the later line.
 * @param step - distance between samples: 1 along a row, the stride down a column.
 * @param count - sample count; always positive.
 * @returns how far, and how widely, the two lines differ.
 */
function seamStats(view: DataView, first: number, gap: number, step: number, count: number): SeamStats {
  let sum = 0
  let changed = 0
  for (let index = 0; index < count; index++) {
    const at = first + index * step
    const difference = Math.abs(view.getUint8(at) - view.getUint8(at + gap))
    sum += difference
    if (difference >= SEAM_STEP) changed += 1
  }
  return { mean: sum / count, coverage: changed / count }
}

/**
 * The reading at one position of a measured axis.
 *
 * {@link seamLines} answers with exactly one reading per line, so every
 * position the seam loops below reach is the reading of a line that exists;
 * the fallback only keeps the indexing total rather than handing an undefined
 * on to the comparisons.
 * @param lines - the axis's readings, from {@link seamLines}.
 * @param index - the position to read; the seam loops never leave the axis.
 * @returns that line's reading.
 */
function seamAt(lines: readonly SeamStats[], index: number): SeamStats {
  /* v8 ignore next -- seamLines returns one reading per line, so every index these loops reach is present. */
  return lines[index] ?? NO_SEAM
}

/**
 * Whether the two lines flanking one band carry different pictures — the
 * question that tells a gutter from a pale strip inside a single photograph.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block the band was measured in.
 * @param horizontal - the band runs down a column rather than across a row.
 * @param band - the band to judge; its flanking lines must both exist.
 * @returns whether enough of the band's two sides changed picture.
 */
function separates(
  view: DataView,
  stride: number,
  block: Block,
  horizontal: boolean,
  band: LineRun,
): boolean {
  const before = band.start - 1
  const extent = horizontal ? block.width : block.height
  /* v8 ignore next 2 -- a band touching an edge is a margin: axisCut, the only caller, drops those before calling this. */
  if (before < 0 || band.end >= extent) return false
  const sides = horizontal
    ? seamStats(view, block.top * stride + block.left + before, band.end - before, stride, block.height)
    : seamStats(view, (block.top + before) * stride + block.left, (band.end - before) * stride, 1, block.width)
  return sides.coverage >= SEPARATION_COVERAGE
}

/**
 * Whether one line sits inside a flat run too wide to be a separator: the
 * inside of a studio backdrop or an overcast sky, which belongs to a panel
 * rather than parting two of them.
 * @param runs - the axis's flat runs.
 * @param extent - the axis length.
 * @param line - the line to place.
 * @returns whether that line is part of a flat expanse this detection reads as picture.
 */
function inWideFlat(runs: readonly LineRun[], extent: number, line: number): boolean {
  const widest = extent * MAX_BAND_FRACTION
  return runs.some(run => run.start <= line && line < run.end && run.end - run.start > widest)
}

/** One axis considered for a cut, with the bands that would perform it. */
interface AxisCut {
  readonly bands: LineRun[]
  readonly thickest: number
}

/**
 * The interior bands of one axis that actually part two pictures, with the
 * thickness of the strongest. A band touching an edge is a margin, not a cut:
 * it is trimmed, never split on.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block being considered.
 * @param horizontal - weigh columns (a cut across the width) rather than rows.
 * @param runs - that axis's flat runs.
 * @returns the qualifying bands and the thickest one's size (0 when there are none).
 */
function axisCut(
  view: DataView,
  stride: number,
  block: Block,
  horizontal: boolean,
  runs: readonly LineRun[],
): AxisCut {
  const extent = horizontal ? block.width : block.height
  const bands = separatorBands(runs, extent)
    .filter(run => run.start > 0 && run.end < extent && separates(view, stride, block, horizontal, run))
  return {
    bands,
    thickest: bands.reduce((widest, run) => Math.max(widest, run.end - run.start), 0),
  }
}

/**
 * Measure every line of one axis of a block against its predecessor.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block to measure.
 * @param horizontal - measure columns (a cut across the width) rather than rows.
 * @returns one reading per line, the first of which is {@link NO_SEAM}.
 */
function seamLines(view: DataView, stride: number, block: Block, horizontal: boolean): SeamStats[] {
  const extent = horizontal ? block.width : block.height
  const lines: SeamStats[] = [NO_SEAM]
  for (let index = 1; index < extent; index++) {
    lines.push(horizontal
      ? seamStats(view, block.top * stride + block.left + index - 1, 1, stride, block.height)
      : seamStats(view, (block.top + index - 1) * stride + block.left, stride, 1, block.width))
  }
  return lines
}

/** Where one axis changes picture outright, and how hard its strongest change is. */
interface AxisSeam {
  readonly bands: LineRun[]
  readonly strength: number
}

/**
 * Group the lines that change picture into the seams they belong to.
 *
 * A seam is seeded by one line the picture changes across in full, then grown
 * outward over the weaker lines beside it — the ramp into a one-pixel gutter
 * and back out of it. What the returned band covers is exactly the lines that
 * belong to neither neighbour: a hard butt-joint yields an empty band, which
 * cuts between two lines without spending either.
 * @param lines - the axis's readings, from {@link seamLines}.
 * @param extent - the axis length.
 * @param runs - the axis's flat runs, which say where the picture has no texture to change.
 * @returns the seams found, in position order, and the strongest seed's level.
 */
function seamBands(lines: readonly SeamStats[], extent: number, runs: readonly LineRun[]): AxisSeam {
  const bands: LineRun[] = []
  const widest = Math.max(1, Math.round(extent * MAX_SEAM_FRACTION))
  let strength = 0
  let index = 1
  while (index < extent) {
    const line = seamAt(lines, index)
    if (line.coverage < SEAM_COVERAGE || line.mean < SEAM_LEVEL) {
      index += 1
      continue
    }
    let start = index
    while (start > 1 && seamAt(lines, start - 1).coverage >= SEAM_EDGE_COVERAGE) start -= 1
    let end = index
    while (end + 1 < extent && seamAt(lines, end + 1).coverage >= SEAM_EDGE_COVERAGE) end += 1
    // A picture that runs into a flat expanse changes over a whole line too;
    // the change is where the sky starts, not where a panel ends.
    const flanked = inWideFlat(runs, extent, start - 1) || inWideFlat(runs, extent, end)
    if (end - start <= widest && !flanked) {
      bands.push({ start, end })
      strength = Math.max(strength, line.mean)
    }
    index = end + 1
  }
  return { bands, strength }
}

/**
 * Where one block changes picture outright, when it carries no drawn gutter
 * to cut on.
 *
 * Plenty of generated collages butt their panels straight together, or part
 * them with a line one pixel wide that no flatness test can hold on to once
 * the encoder has been over it. Both still change the whole line at once,
 * which nothing inside a photograph does.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block to cut.
 * @param measured - the block's flat runs, already measured for the band pass.
 * @returns the axis to cut and the seams to cut on, or null when the block
 * changes picture nowhere that would leave two panels.
 */
function seamCut(
  view: DataView,
  stride: number,
  block: Block,
  measured: BlockRuns,
): { readonly horizontal: boolean; readonly bands: readonly LineRun[] } | null {
  const rows = seamBands(seamLines(view, stride, block, false), block.height, measured.rows)
  const columns = seamBands(seamLines(view, stride, block, true), block.width, measured.columns)
  const byColumns = { horizontal: true, seam: columns, extent: block.width }
  const byRows = { horizontal: false, seam: rows, extent: block.height }
  for (const candidate of columns.strength >= rows.strength ? [byColumns, byRows] : [byRows, byColumns]) {
    if (candidate.seam.bands.length === 0) continue
    if (contentRuns(candidate.seam.bands, candidate.extent).length < 2) continue
    return { horizontal: candidate.horizontal, bands: candidate.seam.bands }
  }
  return null
}

/**
 * Split one block on the given axis and recurse into each piece.
 * @param view - the greyscale plane.
 * @param stride - raster width in pixels.
 * @param block - the block being split.
 * @param horizontal - split across the width rather than down the height.
 * @param bands - the separators to split on, in position order.
 * @param depth - recursion level of the block being split.
 * @param panels - accumulator that collects leaves in reading order.
 */
function cutPieces(
  view: DataView,
  stride: number,
  block: Block,
  horizontal: boolean,
  bands: readonly LineRun[],
  depth: number,
  panels: Block[],
): void {
  const extent = horizontal ? block.width : block.height
  for (const piece of contentRuns(bands, extent)) {
    const child = horizontal
      ? { ...block, left: block.left + piece.start, width: piece.end - piece.start }
      : { ...block, top: block.top + piece.start, height: piece.end - piece.start }
    cut(view, stride, child, depth + 1, panels)
  }
}

/**
 * Cut one block along the axis carrying the stronger separator, then recurse
 * into each piece with the other axis's bands re-measured. A block no drawn
 * gutter crosses falls back to {@link seamCut}, which cuts where the picture
 * itself changes over a whole line.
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
  const rows = axisCut(view, stride, trimmed, false, measured.rows)
  const columns = axisCut(view, stride, trimmed, true, measured.columns)
  if (rows.thickest === 0 && columns.thickest === 0) {
    const seam = seamCut(view, stride, trimmed, measured)
    if (seam === null) {
      panels.push(trimmed)
      return
    }
    cutPieces(view, stride, trimmed, seam.horizontal, seam.bands, depth, panels)
    return
  }
  const horizontal = columns.thickest >= rows.thickest
  cutPieces(view, stride, trimmed, horizontal, horizontal ? columns.bands : rows.bands, depth, panels)
}

/**
 * Find the panels of one collage raster.
 * @param grey - one byte per pixel, row-major, at least `width * height` long.
 * @param width - raster width in pixels.
 * @param height - raster height in pixels.
 * @returns panel boxes in reading order, or an empty list when the raster
 * carries neither a separator the author drew nor a line it changes picture
 * across — one picture, a layout too fine to be read confidently, or a plane
 * too short for its declared size. An empty list is the "nothing to split"
 * answer, never an error.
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
