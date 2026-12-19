/**
 * Real Loader-path guard for an injected namespace plugin. A default export would make
 * `unwrapExports` collapse the namespace and drop `inject`, causing access to `ctx.tools` to
 * fail. Hand-built mounting bypasses that path, so this test unwraps through the real Loader
 * first; see postmortem 0001.
 */

import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as toolGenerateImage from '@deepseek-ai/dsh-tool-generate-image'

class MemoryStore extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 16,
    maxImagesPerMessage: 2,
    maxMessageImageBytes: 16,
    maxImagePixels: 4,
    maxImageDimension: 64,
    mediaTypes: ['image/png'] as const,
  }

  async validateImage(_input: SaveImageAttachment): Promise<void> {}

  async saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    throw new Error('unused')
  }

  async readImage(requested: ImageAttachmentRef, _signal?: AbortSignal): Promise<StoredImageAttachment> {
    return { data: new Uint8Array([1]), ref: requested }
  }
}

describe('dsh-tool-generate-image real-load-path guard', () => {
  it('has no default export and keeps name/inject/Config through unwrapExports', () => {
    expect('default' in toolGenerateImage).toBe(false)

    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(toolGenerateImage) as Record<string, unknown>
    expect(unwrapped).toBe(toolGenerateImage)
    expect(unwrapped.name).toBe('tool-generate-image')
    expect(unwrapped.inject).toEqual(['tools', 'imageGeneration'])
    expect(typeof unwrapped.apply).toBe('function')
  })

  it('boots over ctx.tools through the unwrapped module without an inject error', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(MemoryStore)
    await ctx.plugin(ImageGenerationService, { baseUrl: 'https://mono-image.example' })

    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(toolGenerateImage) as Parameters<Context['plugin']>[0]
    // Mounting the collapsed shape would throw for missing injection here.
    const fiber = await ctx.plugin(unwrapped, {})
    expect(ctx.tools.getAll().map(s => s.name)).toEqual(expect.arrayContaining(['generate_image']))
    await fiber.dispose()
  })
})
