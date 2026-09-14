/**
 * Tests for the per-role tenant entitlements: what each shipped role overlay
 * actually says, and how a login name becomes the overlay list its backend is
 * spawned with. The overlays are asserted as parsed Loader rows rather than
 * text, so a renamed row id or a dropped `maxEscalation` fails here instead of
 * silently widening what a tenant may do.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { loadCordisYaml, type JsExpr } from '../../scripts/cordis-yaml.ts'
import { REPO_ROOT, loadGatewayConfig, type GatewayConfig } from '../src/config.ts'
import { resolveRolePatches } from '../src/supervisor.ts'
import { loadUsers } from '../src/users.ts'

type LoaderRow = {
  readonly id?: string
  readonly disabled?: boolean
  readonly name?: string
  readonly config?: Readonly<Record<string, unknown>>
}

async function rowsOf(relative: string): Promise<LoaderRow[]> {
  const path = fileURLToPath(new URL(`../${relative}`, import.meta.url))
  return loadCordisYaml(await readFile(path, 'utf8')) as LoaderRow[]
}

/** The tenant workspace-root expression every sandbox-policy restatement carries. */
const TENANT_ROOT: JsExpr = { __jsExpr: 'process.env.DSH_TENANT_ROOT ?? process.cwd()' }

function config(over: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    rolePatches: { admin: ['/patches/admin.yml'], member: ['/patches/member.yml'] },
    defaultRole: 'member',
    // Unset means the admin console writes no generated overlays, which is the
    // shipped default and the pre-console behaviour these cases assert.
    consoleOverlayDir: '',
    ...over,
  } as GatewayConfig
}

describe('the shared tenant overlay', () => {
  it('pins the escalation ceiling to workspace-write alongside the mode and root', async () => {
    const rows = await rowsOf('tenant.cordis.patch.yml')
    expect(rows.find(row => row.id === 'sandbox-policy')?.config).toEqual({
      mode: 'workspace-write',
      workspaceRoot: TENANT_ROOT,
      maxEscalation: 'workspace-write',
    })
  })
})

describe('the member role overlay', () => {
  it('narrows the entitlement policy instead of disabling the image-generation host rows', async () => {
    const rows = await rowsOf('roles/member.cordis.patch.yml')
    expect(rows).toEqual([
      {
        id: 'entitlement-policy',
        name: '@deepseek-ai/dsh-entitlement-policy',
        config: {
          resetTimezone: 'Asia/Shanghai',
          allow: {
            'image2.model': ['gpt-image-2', 'nano-banana-2'],
            'image2.hdSize': [],
            'image2.variants': [1, 2],
          },
          dailyLimits: {
            'image2.model': { 'gpt-image-2': 40, 'nano-banana-2': 40 },
            'generateImage.images': { default: 20 },
          },
        },
      },
    ])
  })
})

describe('the admin role overlay', () => {
  it('restates the whole sandbox-policy config while lifting the ceiling', async () => {
    const rows = await rowsOf('roles/admin.cordis.patch.yml')
    const policy = rows.find(row => row.id === 'sandbox-policy')
    expect(policy?.name).toBe('@deepseek-ai/dsh-sandbox-policy')
    // A patch replaces the row's whole config, so mode and root must survive
    // the restatement that raises maxEscalation.
    expect(policy?.config).toEqual({
      mode: 'workspace-write',
      workspaceRoot: TENANT_ROOT,
      maxEscalation: 'danger-full-access',
    })
  })

  it('puts danger-full-access back in the preset selector the tenant overlay trimmed', async () => {
    const rows = await rowsOf('roles/admin.cordis.patch.yml')
    const permission = rows.find(row => row.id === 'permission')
    expect(permission?.name).toBe('@deepseek-ai/dsh-permission-presets')
    expect(permission?.config).toEqual({
      defaultPreset: 'workspace-write',
      presets: {
        'read-only': { sandbox: 'read-only', approval: 'ask' },
        'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
        'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
      },
    })
  })

  it('leaves the image-generation rows alone, so admins keep them', async () => {
    const rows = await rowsOf('roles/admin.cordis.patch.yml')
    expect(rows.some(row => row.disabled === true)).toBe(false)
  })
})

describe('the role column of the user table', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-gateway-roles-'))
  afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

  const written = (body: string): string => {
    const file = join(dir, `users-${String(Math.random()).slice(2)}.yaml`)
    writeFileSync(file, body)
    return file
  }
  const verifier = 'scrypt$16384$8$1$c2FsdA$aGFzaA'

  it('reads an optional role and leaves it absent when unset', () => {
    const file = written(`users:\n  - name: alice\n    password: ${verifier}\n    role: admin\n  - name: bob\n    password: ${verifier}\n`)
    const users = loadUsers(file)
    expect(users.get('alice')?.role).toBe('admin')
    expect(users.get('bob')?.role).toBeUndefined()
  })

  it('rejects a role that could not be a rolePatches key', () => {
    expect(() => loadUsers(written(`users:\n  - name: alice\n    password: ${verifier}\n    role: 'Admin User'\n`)))
      .toThrow(/is not a valid role name/)
    expect(() => loadUsers(written(`users:\n  - name: alice\n    password: ${verifier}\n    role: 7\n`)))
      .toThrow(/non-string "role"/)
  })
})

describe('the rolePatches deployment setting', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-gateway-config-'))
  afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

  const written = (body: string): string => {
    const file = join(dir, `gateway-${String(Math.random()).slice(2)}.yaml`)
    writeFileSync(file, body)
    return file
  }

  it('resolves each role entry against the repo root and defaults the role name', () => {
    const loaded = loadGatewayConfig(written('harness:\n  rolePatches:\n    admin:\n      - gateway/roles/admin.cordis.patch.yml\n'))
    expect(loaded.rolePatches).toEqual({ admin: [resolve(REPO_ROOT, 'gateway/roles/admin.cordis.patch.yml')] })
    expect(loaded.defaultRole).toBe('member')
  })

  it('is empty without the section, and rejects a malformed one', () => {
    expect(loadGatewayConfig(written('harness: {}\n')).rolePatches).toEqual({})
    expect(() => loadGatewayConfig(written('harness:\n  rolePatches: [admin]\n')))
      .toThrow(/"rolePatches" must be a mapping of role name to a list of strings/)
    expect(() => loadGatewayConfig(written('harness:\n  rolePatches:\n    admin: nope\n')))
      .toThrow(/"rolePatches.admin" must be a list of strings/)
  })

  it('ships an overlay file for every role the default deployment names', async () => {
    const shipped = loadGatewayConfig()
    expect(Object.keys(shipped.rolePatches).sort()).toEqual(['admin', 'member'])
    expect(shipped.rolePatches[shipped.defaultRole]).toBeDefined()
    for (const path of Object.values(shipped.rolePatches).flat()) {
      expect((await readFile(path, 'utf8')).length).toBeGreaterThan(0)
    }
  })
})

describe('resolveRolePatches', () => {
  it('selects the declared role, and the configured default without one', () => {
    expect(resolveRolePatches(config(), 'alice', 'admin')).toEqual(['/patches/admin.yml'])
    expect(resolveRolePatches(config(), 'bob', undefined)).toEqual(['/patches/member.yml'])
    expect(resolveRolePatches(config({ defaultRole: 'admin' }), 'bob', undefined)).toEqual(['/patches/admin.yml'])
  })

  it('fails loud on an undefined role instead of downgrading to another one', () => {
    expect(() => resolveRolePatches(config(), 'bob', 'operator'))
      .toThrow('gateway: user "bob" has role "operator", which harness.rolePatches does not define')
    expect(() => resolveRolePatches(config({ defaultRole: 'nobody' }), 'bob', undefined))
      .toThrow('has role "nobody"')
  })

  it('adds nothing when the deployment configures no role table', () => {
    expect(resolveRolePatches(config({ rolePatches: {} }), 'bob', 'admin')).toEqual([])
  })
})
