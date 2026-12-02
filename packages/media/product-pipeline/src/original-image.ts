/** File formats shared by original upload, preview and generation. */
import { extname } from 'node:path'

/**
 * Read the declared media type of an original from its file name.
 * @param name - original file name.
 * @returns the supported type, or undefined for other extensions.
 */
export function originalImageType(name: string): 'image/jpeg' | 'image/png' | undefined {
  switch (extname(name).toLowerCase()) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.png': return 'image/png'
    default: return undefined
  }
}
