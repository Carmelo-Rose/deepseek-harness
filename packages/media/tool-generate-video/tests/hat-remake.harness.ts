/** Loader composition shared by keyless media tests and the optional live e2e. */

import { accessSync, constants } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { delimiter as pathDelimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import FileSystemLocal from '@deepseek-ai/dsh-fs-local'
import ImageGeneration from '@deepseek-ai/dsh-image-generation'
import SubprocessLocal from '@deepseek-ai/dsh-subprocess-local'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as VideoAnalysis from '@deepseek-ai/dsh-tool-video-to-prompt'
import * as ToolGenerateVideo from '../src/index.ts'

type ConfigScalar = string | number | boolean

/** Per-provider settings serialized into a test-only Loader composition. */
export interface HatRemakeProviderConfig {
  readonly image: Readonly<Record<string, ConfigScalar | undefined>>
  readonly analysis: Readonly<Record<string, ConfigScalar | undefined>>
  readonly video: Readonly<Record<string, ConfigScalar | undefined>>
}

/** Resolve a local test executable without a shell or a platform-specific command. */
export function findExecutable(name: string): string | undefined {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  for (const directory of (process.env.PATH ?? '').split(pathDelimiter)) {
    for (const extension of extensions) {
      const candidate = join(directory, `${name}${extension}`)
      try {
        accessSync(candidate, constants.X_OK)
      } catch (_notExecutable) {
        /* try the next PATH entry */
        continue
      }
      return candidate
    }
  }
  return undefined
}

/** Construct the production media services through the real Cordis Loader. */
export async function bootHatRemakeComposition(input: {
  readonly root: string
  readonly dshHome: string
  readonly cwd: string
  readonly ffmpegCommand: string
  readonly ffprobeCommand: string
  readonly providers: HatRemakeProviderConfig
}): Promise<Context> {
  const configPath = join(input.root, 'cordis.yml')
  const rows: Array<{ name: string; config?: Record<string, ConfigScalar | undefined> }> = [
    { name: '@deepseek-ai/dsh-attachment-local', config: { dshHome: input.dshHome } },
    { name: '@deepseek-ai/dsh-fs-local', config: { cwd: input.cwd } },
    { name: '@deepseek-ai/dsh-subprocess-local' },
    { name: 'memory-session-data' },
    { name: '@deepseek-ai/dsh-session-projection' },
    { name: '@deepseek-ai/dsh-system-prompt' },
    { name: '@deepseek-ai/dsh-tools' },
    { name: '@deepseek-ai/dsh-image-generation', config: { ...input.providers.image } },
    { name: '@deepseek-ai/dsh-tool-video-to-prompt', config: { ...input.providers.analysis } },
    { name: '@deepseek-ai/dsh-tool-generate-video', config: {
      ...input.providers.video,
      ffmpegCommand: input.ffmpegCommand,
      ffprobeCommand: input.ffprobeCommand,
    } },
  ]
  await writeFile(configPath, rows.map(({ name, config }) => {
    const lines = [`- name: ${JSON.stringify(name)}`]
    const entries = Object.entries(config ?? {}).filter((entry): entry is [string, ConfigScalar] => entry[1] !== undefined)
    if (entries.length > 0) {
      lines.push('  config:')
      for (const [key, value] of entries) {
        lines.push(`    ${key}: ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`)
      }
    }
    return lines.join('\n')
  }).join('\n') + '\n')

  const context = new Context()
  context.baseUrl = `${pathToFileURL(input.root).href}/`
  try {
    await context.plugin(Loader)
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-attachment-local', AttachmentLocal],
      ['@deepseek-ai/dsh-fs-local', FileSystemLocal],
      ['@deepseek-ai/dsh-subprocess-local', SubprocessLocal],
      ['memory-session-data', MemorySessionDataService],
      ['@deepseek-ai/dsh-session-projection', SessionProjections],
      ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
      ['@deepseek-ai/dsh-tools', ToolRuntime],
      ['@deepseek-ai/dsh-image-generation', ImageGeneration],
      ['@deepseek-ai/dsh-tool-video-to-prompt', VideoAnalysis],
      ['@deepseek-ai/dsh-tool-generate-video', ToolGenerateVideo],
    ])
    context.loader.builtins.include = class SourcePlaneInclude extends Include {
      override import(name: string, getOuterStack?: () => string[]): unknown {
        if (name.startsWith('.') || name.startsWith('cordis:')) return super.import(name, getOuterStack)
        const module = modules.get(name)
        if (module === undefined) throw new Error(`unexpected Loader import: ${name}`)
        return module
      }
    }
    await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await context.loader.await()
    const required = ['attachments', 'fs', 'subprocess', 'systemPrompt', 'tools', 'imageGeneration', 'videoPromptAnalysis'] as const
    const missing = required.filter(name => context.get(name) === undefined)
    if (missing.length > 0) throw new Error(`test Loader did not register services: ${missing.join(', ')}`)
    return context
  } catch (error) {
    await context.fiber.dispose()
    throw error
  }
}
