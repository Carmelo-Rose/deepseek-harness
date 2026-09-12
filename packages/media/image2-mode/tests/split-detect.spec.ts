import { describe, expect, it } from 'vitest'
import { detectImage2Panels, IMAGE2_MAX_PANELS } from '../src/split-detect.ts'
import type { Image2PanelBox } from '../src/types.ts'

/** A plane of separator colour; panels are painted onto it. */
function plane(width: number, height: number, level = 255): Uint8Array {
  return new Uint8Array(width * height).fill(level)
}

/**
 * Paint a rectangle of picture: a deterministic pattern whose every row and
 * column carries texture, which is what tells a panel from a gutter.
 */
function picture(
  grey: Uint8Array,
  stride: number,
  box: Image2PanelBox,
): void {
  for (let y = box.top; y < box.top + box.height; y++) {
    for (let x = box.left; x < box.left + box.width; x++) {
      grey[y * stride + x] = (x * 37 + y * 91) % 256
    }
  }
}

/** Paint a rectangle of one flat level — a plate with no picture in it. */
function flat(grey: Uint8Array, stride: number, box: Image2PanelBox, level: number): void {
  for (let y = box.top; y < box.top + box.height; y++) {
    grey.fill(level, y * stride + box.left, y * stride + box.left + box.width)
  }
}

/**
 * Paint a rectangle the way a photograph reads: textured enough on both axes
 * that no line of it is flat, but smooth enough from one line to the next that
 * neighbouring lines stay all but identical. That second property is what
 * {@link picture} does not have and what seam detection is measured against —
 * a photograph changes gradually, and a panel edge changes at once.
 * @param grey - the plane to paint on.
 * @param stride - the plane's width in pixels.
 * @param box - the rectangle to fill.
 * @param base - the darkest level it reaches.
 * @param span - how many levels above `base` it ramps over before wrapping.
 */
function photo(
  grey: Uint8Array,
  stride: number,
  box: Image2PanelBox,
  base: number,
  span: number,
): void {
  for (let y = box.top; y < box.top + box.height; y++) {
    for (let x = box.left; x < box.left + box.width; x++) {
      grey[y * stride + x] = base + ((x + y) % span)
    }
  }
}

describe('detectImage2Panels', () => {
  it('cuts a two-by-two grid on its gutters and leaves the gutters out', () => {
    const width = 200
    const height = 200
    const grey = plane(width, height)
    for (const box of [
      { left: 0, top: 0, width: 98, height: 98 },
      { left: 102, top: 0, width: 98, height: 98 },
      { left: 0, top: 102, width: 98, height: 98 },
      { left: 102, top: 102, width: 98, height: 98 },
    ]) picture(grey, width, box)

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 98, height: 98 },
      { left: 0, top: 102, width: 98, height: 98 },
      { left: 102, top: 0, width: 98, height: 98 },
      { left: 102, top: 102, width: 98, height: 98 },
    ])
  })

  it('cuts one hero beside a stack of three, the layout a marketing collage uses', () => {
    const width = 300
    const height = 400
    const grey = plane(width, height)
    picture(grey, width, { left: 0, top: 0, width: 196, height: 400 })
    picture(grey, width, { left: 200, top: 0, width: 100, height: 130 })
    picture(grey, width, { left: 200, top: 134, width: 100, height: 130 })
    picture(grey, width, { left: 200, top: 268, width: 100, height: 132 })

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 196, height: 400 },
      { left: 200, top: 0, width: 100, height: 130 },
      { left: 200, top: 134, width: 100, height: 130 },
      { left: 200, top: 268, width: 100, height: 132 },
    ])
  })

  it('trims the flat border around a split instead of publishing it as picture', () => {
    const width = 220
    const height = 120
    const grey = plane(width, height)
    picture(grey, width, { left: 10, top: 10, width: 95, height: 100 })
    picture(grey, width, { left: 110, top: 10, width: 100, height: 100 })

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 10, top: 10, width: 95, height: 100 },
      { left: 110, top: 10, width: 100, height: 100 },
    ])
  })

  it('reads a picture with no separator as nothing to split', () => {
    const width = 120
    const height = 120
    const grey = plane(width, height)
    picture(grey, width, { left: 0, top: 0, width, height })

    expect(detectImage2Panels(grey, width, height)).toEqual([])
  })

  it('reads a blank plate as nothing to split', () => {
    expect(detectImage2Panels(plane(80, 80), 80, 80)).toEqual([])
  })

  it('drops a blank panel and keeps the two that carry a picture', () => {
    const width = 300
    const height = 100
    const grey = plane(width, height)
    picture(grey, width, { left: 0, top: 0, width: 96, height: 100 })
    flat(grey, width, { left: 100, top: 0, width: 96, height: 100 }, 30)
    picture(grey, width, { left: 200, top: 0, width: 100, height: 100 })

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 96, height: 100 },
      { left: 200, top: 0, width: 100, height: 100 },
    ])
  })

  it('keeps a wide flat expanse inside one panel rather than cutting on it', () => {
    const width = 100
    const height = 200
    const grey = plane(width, height)
    picture(grey, width, { left: 0, top: 0, width, height: 60 })
    picture(grey, width, { left: 0, top: 140, width, height: 60 })

    expect(detectImage2Panels(grey, width, height)).toEqual([])
  })

  it('refuses a reading that produces more panels than one split may commit', () => {
    const width = 400
    const height = 500
    const grey = plane(width, height)
    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 5; row++) {
        picture(grey, width, { left: column * 100, top: row * 100, width: 96, height: 96 })
      }
    }
    const detected = detectImage2Panels(grey, width, height)

    expect(detected).toEqual([])
    expect(IMAGE2_MAX_PANELS).toBe(16)
  })

  it('stops cutting at the recursion limit and keeps the rest of the nesting whole', () => {
    const width = 480
    const height = 480
    const grey = plane(width, height)
    // Five nested divisions, each offset so it never lines up with a sibling's:
    // four of them are cut, and the fifth is inside a block the limit closes.
    picture(grey, width, { left: 0, top: 0, width: 200, height: 480 })
    picture(grey, width, { left: 204, top: 0, width: 276, height: 220 })
    picture(grey, width, { left: 204, top: 224, width: 116, height: 256 })
    picture(grey, width, { left: 324, top: 224, width: 156, height: 126 })
    picture(grey, width, { left: 324, top: 354, width: 76, height: 126 })
    picture(grey, width, { left: 404, top: 354, width: 76, height: 126 })

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 200, height: 480 },
      { left: 204, top: 0, width: 276, height: 220 },
      { left: 204, top: 224, width: 116, height: 256 },
      { left: 324, top: 224, width: 156, height: 126 },
      // The pair inside this one is one panel: the limit stopped the cut.
      { left: 324, top: 354, width: 156, height: 126 },
    ])
  })

  it('reads an alternating hairline pattern as nothing rather than as panels', () => {
    const width = 40
    const height = 40
    const grey = plane(width, height)
    for (let y = 0; y < height; y += 2) {
      picture(grey, width, { left: 0, top: y, width, height: 1 })
    }

    expect(detectImage2Panels(grey, width, height)).toEqual([])
  })

  it('cuts two pictures butted straight together, with no gutter to read', () => {
    const width = 200
    const height = 100
    const grey = plane(width, height)
    photo(grey, width, { left: 0, top: 0, width: 100, height }, 0, 97)
    photo(grey, width, { left: 100, top: 0, width: 100, height }, 150, 50)

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 100, height: 100 },
      { left: 100, top: 0, width: 100, height: 100 },
    ])
  })

  it('cuts on a gutter one pixel wide that carries too much noise to read as flat', () => {
    const width = 200
    const height = 100
    const grey = plane(width, height)
    photo(grey, width, { left: 0, top: 0, width: 99, height }, 0, 97)
    // The gutter a generator drew and an encoder roughed up: one pixel wide,
    // nearly white, and never twice the same level.
    for (let y = 0; y < height; y++) grey[y * width + 99] = 250 - (y % 24)
    photo(grey, width, { left: 100, top: 0, width: 100, height }, 150, 50)

    expect(detectImage2Panels(grey, width, height)).toEqual([
      { left: 0, top: 0, width: 99, height: 100 },
      { left: 100, top: 0, width: 100, height: 100 },
    ])
  })

  it('reads a pale flat strip with the same picture on both sides as picture', () => {
    const width = 200
    const height = 100
    const grey = plane(width, height)
    photo(grey, width, { left: 0, top: 0, width, height }, 230, 16)
    // An overcast sky losing its last texture for three rows: flat, thin
    // enough to pass for a gutter, and the same sky above it as below it.
    flat(grey, width, { left: 0, top: 40, width, height: 3 }, 237)

    expect(detectImage2Panels(grey, width, height)).toEqual([])
  })

  it('refuses a plane that is smaller than the size it declares', () => {
    expect(detectImage2Panels(plane(10, 10), 20, 20)).toEqual([])
    expect(detectImage2Panels(plane(1, 1), 0, 10)).toEqual([])
    expect(detectImage2Panels(plane(1, 1), 10, 0)).toEqual([])
  })
})
