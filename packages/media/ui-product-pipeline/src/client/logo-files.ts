/** Image files and folder groups for the logo-removal composer. */
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'

const IMAGE_NAME = /\.(?:jpe?g|png)$/iu

/** One folder original held as a manual composer draft. */
export interface LogoMaterial {
  readonly id: DraftAttachmentId
  readonly file: File
  readonly relativePath: string
}

/**
 * Tell whether a picked file is an image the logo-removal Host accepts.
 * @param file - a picked or dropped file.
 * @returns whether the host would count it as a JPEG or PNG.
 */
export function isLogoImage(file: File): boolean {
  return IMAGE_NAME.test(file.name) || file.type === 'image/jpeg' || file.type === 'image/png'
}

/**
 * Name a folder original by its path inside the picked folder.
 * @param file - a folder original.
 * @returns `webkitRelativePath` when the browser recorded one, otherwise the file name.
 */
export function logoRelativePath(file: File): string {
  const relative = file.webkitRelativePath
  return typeof relative === 'string' && relative.length > 0 ? relative : file.name
}

/**
 * Group materials by the first relative-path segment.
 * @param materials - logo folder drafts in composer order.
 * @returns one entry per folder, in first-seen order.
 */
export function logoFolders(materials: readonly LogoMaterial[]): Array<{ name: string; materials: readonly LogoMaterial[] }> {
  const folders = new Map<string, LogoMaterial[]>()
  for (const material of materials) {
    const slash = material.relativePath.indexOf('/')
    const name = slash > 0 ? material.relativePath.slice(0, slash) : material.relativePath
    const group = folders.get(name) ?? []
    group.push(material)
    folders.set(name, group)
  }
  return [...folders].map(([name, group]) => ({ name, materials: group }))
}
