/** Browser-side saving of one stored image, shared by the gallery and the history dialog. */

/** Delay before a converted PNG's object URL is released, so the browser has started the save. */
const OBJECT_URL_RELEASE_MS = 60_000

/**
 * File extension implied by one image's verified media type.
 * @param mediaType - the stored image's media type, e.g. `image/jpeg`.
 * @returns the extension without a dot.
 */
export function extensionOf(mediaType: string): string {
  return mediaType === 'image/jpeg' ? 'jpg' : mediaType.slice('image/'.length)
}

/**
 * Filename a converted WebP is saved under: the same stem, saved as a PNG.
 * @param filename - the name the image would be saved under unchanged.
 * @returns the name with a trailing `.webp` or `.png` replaced by `.png`.
 */
export function pngFilenameOf(filename: string): string {
  return `${filename.replace(/\.(?:webp|png)$/iu, '')}.png`
}

/** Trigger one browser download of an already-resolved image URL. */
function saveUrl(src: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = src
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.click()
}

/** Decode one image URL and re-encode it as PNG, keeping its pixels and alpha. */
async function convertToPng(src: string): Promise<Blob> {
  const bitmap = await createImageBitmap(await (await fetch(src)).blob())
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (context === null) throw /* plain-error: convertToPng throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Image conversion unavailable')
    context.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob === null) reject(/* plain-error: convertToPng constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('PNG encoding failed'))
        else resolve(blob)
      }, 'image/png')
    })
  } finally {
    bitmap.close()
  }
}

/**
 * Prepare an image for inclusion in a download archive.
 * @param src - resolved URL of the stored image.
 * @param filename - preferred file name.
 * @param mediaType - the stored image's verified media type.
 * @returns image bytes and a name matching their format; WebP is converted to PNG when possible.
 */
export async function imageForArchive(src: string, filename: string, mediaType: string): Promise<{ blob: Blob; filename: string }> {
  const storedName = `${filename.replace(/\.[^./\\]+$/u, '')}.${extensionOf(mediaType)}`
  if (mediaType === 'image/webp') {
    try {
      return { blob: await convertToPng(src), filename: pngFilenameOf(storedName) }
    } catch (_error: unknown) {
      // Preserve the original if this browser cannot convert the image.
    }
  }
  const response = await fetch(src)
  if (!response.ok) throw /* plain-error: imageForArchive throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Image download failed: ${String(response.status)}`)
  return { blob: await response.blob(), filename: storedName }
}

/**
 * Download an attachment in PNG format, preserving transparency.
 * @param src - resolved original attachment URL.
 * @param filename - preferred layer name.
 * @param mediaType - stored attachment format.
 * @returns once the browser starts the save.
 */
export async function downloadPng(src: string, filename: string, mediaType: string): Promise<void> {
  const name = pngFilenameOf(filename.replace(/\.[^./\\]+$/u, ''))
  if (mediaType === 'image/png') {
    saveUrl(src, name)
    return
  }
  savePngBlob(await convertToPng(src), name)
}

/**
 * Download a locally encoded PNG and release its temporary URL after the browser starts saving.
 * @param png - encoded image bytes.
 * @param filename - file name including its PNG extension.
 */
export function savePngBlob(png: Blob, filename: string): void {
  const url = URL.createObjectURL(png)
  try {
    saveUrl(url, filename)
  } finally {
    setTimeout(() => { URL.revokeObjectURL(url) }, OBJECT_URL_RELEASE_MS)
  }
}

/**
 * Save one stored image. The generation vendor occasionally hands back WebP, which
 * Windows cannot preview and many upload forms reject, so a WebP is saved as a PNG;
 * every other format is saved untouched. If the conversion fails the original WebP is
 * still saved: a usable file in the wrong format beats a silent no-op.
 * @param src - resolved URL of the stored image.
 * @param filename - the name to save it under.
 * @param mediaType - the stored image's verified media type.
 * @returns settles once the save has been requested.
 */
export async function downloadImage(src: string, filename: string, mediaType: string): Promise<void> {
  if (mediaType !== 'image/webp') {
    saveUrl(src, filename)
    return
  }
  let png: Blob
  try {
    png = await convertToPng(src)
  } catch {
    saveUrl(src, filename)
    return
  }
  savePngBlob(png, pngFilenameOf(filename))
}
