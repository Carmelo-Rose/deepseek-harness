import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { registerWorkspaceDownloadRoutes } from '../src/downloads.ts'
import {
  WORKSPACE_DIRECTORY_ARCHIVE_PATH,
  WORKSPACE_FILE_DOWNLOAD_PATH,
} from '../src/types.ts'

const temps: string[] = []

afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

async function setup(options?: {
  downloadMaxBytes?: number
  archiveMaxFiles?: number
  archiveMaxBytes?: number
}) {
  const workspace = await mkdtemp(join(tmpdir(), 'dsh-downloads-ws-'))
  const outside = await mkdtemp(join(tmpdir(), 'dsh-downloads-out-'))
  temps.push(workspace, outside)

  const ctx = new Context()
  await ctx.plugin(FsLocal)
  const routes = new Map<string, (request: Request) => Promise<Response>>()
  ctx.provide('connection', {
    fetch: {
      register: (route: { path: string; fetch: (request: Request) => Promise<Response> }) => {
        routes.set(route.path, route.fetch)
      },
    },
  } as never)

  const host = {
    scopeOf: async (sessionId: SessionId) =>
      sessionId === 's1' ? { sessionId, workspaceRoot: workspace } : undefined,
  }
  registerWorkspaceDownloadRoutes(ctx, host, {
    download: { maxFileBytes: options?.downloadMaxBytes ?? 1024 * 1024 },
    archive: {
      maxFiles: options?.archiveMaxFiles ?? 100,
      maxBytes: options?.archiveMaxBytes ?? 1024 * 1024,
    },
  })

  return {
    workspace,
    outside,
    dispose: () => ctx.fiber.dispose(),
    get: async (routePath: string, params: Record<string, string>) => {
      const handler = routes.get(routePath)
      if (handler === undefined) throw new Error(`missing route ${routePath}`)
      const url = new URL(`http://127.0.0.1${routePath}`)
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
      return handler(new Request(url))
    },
  }
}

describe('workspace download routes', () => {
  it('streams a regular file and rejects directories, missing paths, and oversized files', async () => {
    const f = await setup({ downloadMaxBytes: 10 })
    try {
      await writeFile(join(f.workspace, 'hello.txt'), 'hello')
      await writeFile(join(f.workspace, 'large.txt'), '0123456789ABCDEF')
      await mkdir(join(f.workspace, 'sub'))

      const ok = await f.get(WORKSPACE_FILE_DOWNLOAD_PATH, { sessionId: 's1', path: 'hello.txt' })
      expect(ok.status).toBe(200)
      expect(ok.headers.get('content-disposition')).toContain('hello.txt')
      expect(await ok.text()).toBe('hello')

      const dirRes = await f.get(WORKSPACE_FILE_DOWNLOAD_PATH, { sessionId: 's1', path: 'sub' })
      expect(dirRes.status).toBe(403)

      const missingRes = await f.get(WORKSPACE_FILE_DOWNLOAD_PATH, { sessionId: 's1', path: 'nope.txt' })
      expect(missingRes.status).toBe(404)

      const tooLarge = await f.get(WORKSPACE_FILE_DOWNLOAD_PATH, { sessionId: 's1', path: 'large.txt' })
      expect(tooLarge.status).toBe(413)
    } finally {
      await f.dispose()
    }
  })

  it('archives a workspace directory into a valid ZIP and blocks outside paths and symlinks', async () => {
    const f = await setup()
    try {
      await mkdir(join(f.workspace, 'docs', 'nested'), { recursive: true })
      await writeFile(join(f.workspace, 'docs', 'readme.txt'), 'readme-body')
      await writeFile(join(f.workspace, 'docs', '.hidden'), 'secret')
      await writeFile(join(f.workspace, 'docs', 'nested', 'note.md'), 'nested-body')
      await writeFile(join(f.outside, 'secret.txt'), 'outside')
      try {
        await symlink(join(f.outside, 'secret.txt'), join(f.workspace, 'docs', 'link.txt'))
      } catch (_symlinkDenied) {
        // Windows environments without Developer Mode may disallow file symlinks.
      }

      const res = await f.get(WORKSPACE_DIRECTORY_ARCHIVE_PATH, { sessionId: 's1', path: 'docs' })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/zip')
      const bytes = new Uint8Array(await res.arrayBuffer())
      const entries = unzipSync(bytes)
      expect(strFromU8(entries['readme.txt']!)).toBe('readme-body')
      expect(strFromU8(entries['nested/note.md']!)).toBe('nested-body')
      expect(entries['.hidden']).toBeUndefined()
      expect(entries['link.txt']).toBeUndefined()

      const escaped = await f.get(WORKSPACE_DIRECTORY_ARCHIVE_PATH, { sessionId: 's1', path: f.outside })
      expect(escaped.status).toBe(403)
    } finally {
      await f.dispose()
    }
  })
})
