import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import SessionStore from '@deepseek-ai/dsh-session'
import ProductPipeline, { type Config } from '../../src/index.ts'

/** Real Loader composition, with the same durable storage used by product profiles. */
export async function bootProductStorage(root: string, overrides: Config = {}): Promise<Context> {
  const ctx = new Context()

  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-storage', Storage], ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain], ['@deepseek-ai/dsh-attachment-local', LocalAttachmentStore],
    ['@deepseek-ai/dsh-image-generation', ImageGenerationService], ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-product-pipeline', ProductPipeline],
  ])
  ctx.loader.builtins.include = class extends Include {
    override import(name: string): unknown {
      if (name.startsWith('cordis:')) return super.import(name)
      const plugin = modules.get(name)
      if (plugin === undefined) throw new Error(`unexpected Loader import ${name}`)
      return plugin
    }
  }
  const config = join(root, 'cordis.yml')
  await writeFile(config, [
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'", '  config:', `    root: ${JSON.stringify(join(root, 'storage'))}`,
    "- name: '@deepseek-ai/dsh-storage-domain'", '  config:', '    backend: json',
    "- name: '@deepseek-ai/dsh-attachment-local'", '  config:', `    dshHome: ${JSON.stringify(join(root, 'home'))}`,
    "- name: '@deepseek-ai/dsh-image-generation'", "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-product-pipeline'", '  config:', `    sourceRoot: ${JSON.stringify(join(root, 'source'))}`,
    ...Object.entries(overrides).map(([key, value]) => '    ' + key + ': ' + JSON.stringify(value)),
    '',
  ].join('\n'))
  try {
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    return ctx
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
