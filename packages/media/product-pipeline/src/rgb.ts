/** Shared raw RGB channel access for product-pipeline image analysis. */

/** Read one sample into a scratch record without allocating per pixel. */
function readRgbPixel(
  data: Uint8Array,
  offset: number,
  pixel: { red: number; green: number; blue: number },
): void {
  pixel.red = data[offset] ?? 0
  pixel.green = data[offset + 1] ?? 0
  pixel.blue = data[offset + 2] ?? 0
}

/**
 * Visit RGB samples inside a pixel rectangle in row-major order.
 * @param data - interleaved raw pixel bytes.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @param channels - byte count per pixel.
 * @param bounds - half-open pixel rectangle to visit.
 * @param visit - receives coordinates and RGB channels for each sample.
 * @returns nothing.
 */
export function forEachRgbPixel(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
  bounds: { left: number; top: number; right: number; bottom: number },
  visit: (x: number, y: number, red: number, green: number, blue: number) => void,
): void {
  const pixel = { red: 0, green: 0, blue: 0 }
  const right = Math.min(bounds.right, width)
  const bottom = Math.min(bounds.bottom, height)
  for (let y = bounds.top; y < bottom; y += 1) {
    for (let x = bounds.left; x < right; x += 1) {
      readRgbPixel(data, (y * width + x) * channels, pixel)
      visit(x, y, pixel.red, pixel.green, pixel.blue)
    }
  }
}
