/**
 * The local user table: gateway/users.yaml holding a name, an scrypt hash, and
 * an optional entitlement role per person. No directory service, no
 * self-registration — an operator runs `adduser` and hands the password over.
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import yaml from 'js-yaml'

/** scrypt cost parameters; 128 * N * r = 16 MiB, inside Node's default maxmem. */
const SCRYPT_N = 16_384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

/**
 * Names double as directory names under the tenant root and as the subject of
 * a signed cookie, so the character set is deliberately narrow: no separators,
 * no spaces, no Windows-reserved punctuation, no leading dot.
 */
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/

/**
 * Role names double as keys of the gateway's `harness.rolePatches` mapping, so
 * they carry the same narrow character set as login names: no separators, no
 * spaces, nothing a YAML key would have to quote.
 */
const ROLE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/

/** One row of the user table. */
export interface GatewayUser {
  /** Login name, also the tenant directory name. */
  readonly name: string
  /** Encoded scrypt verifier. */
  readonly password: string
  /** Entitlement role, resolved against `harness.rolePatches`; absent means the configured default role. */
  readonly role?: string
}

/**
 * Whether a login name is usable as both a cookie subject and a directory name.
 * @param name - the candidate name.
 * @returns true when the name is acceptable.
 */
export function isValidUsername(name: string): boolean {
  return USERNAME_PATTERN.test(name)
}

/**
 * Whether a role name is usable as a `harness.rolePatches` key.
 * @param role - the candidate role.
 * @returns true when the role is acceptable.
 */
export function isValidRole(role: string): boolean {
  return ROLE_PATTERN.test(role)
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolveKey, rejectKey) => {
    scrypt(password, salt, KEY_BYTES, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (error, key) => {
      if (error) rejectKey(error)
      else resolveKey(key)
    })
  })
}

/**
 * Hash a password into the stored verifier format.
 * @param password - the plaintext, never persisted.
 * @returns `scrypt$N$r$p$<saltBase64>$<hashBase64>`.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt)
  return [
    'scrypt', String(SCRYPT_N), String(SCRYPT_R), String(SCRYPT_P),
    salt.toString('base64'), key.toString('base64'),
  ].join('$')
}

/**
 * Verify a password against a stored verifier in constant time.
 * @param password - the submitted plaintext.
 * @param stored - the verifier from users.yaml.
 * @returns true only on an exact match of a well-formed verifier.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, rawN, rawR, rawP, rawSalt, rawHash] = parts
  const cost = { N: Number(rawN), r: Number(rawR), p: Number(rawP) }
  if (!Number.isInteger(cost.N) || !Number.isInteger(cost.r) || !Number.isInteger(cost.p)) return false
  if (cost.N < 1024 || cost.N > 1_048_576 || cost.r < 1 || cost.r > 32 || cost.p < 1 || cost.p > 16) return false
  const salt = Buffer.from(rawSalt ?? '', 'base64')
  const expected = Buffer.from(rawHash ?? '', 'base64')
  if (salt.byteLength === 0 || expected.byteLength === 0) return false
  const actual = await new Promise<Buffer | undefined>((resolveKey) => {
    scrypt(password, salt, expected.byteLength, cost, (error, key) => { resolveKey(error ? undefined : key) })
  })
  if (actual === undefined || actual.byteLength !== expected.byteLength) return false
  return timingSafeEqual(actual, expected)
}

function parseUsers(content: string, file: string): Map<string, GatewayUser> {
  const parsed: unknown = yaml.load(content)
  const rows = typeof parsed === 'object' && parsed !== null && 'users' in parsed
    ? (parsed as { users: unknown }).users
    : undefined
  if (rows === undefined || rows === null) return new Map()
  if (!Array.isArray(rows)) throw new Error(`gateway users: ${file} must declare a "users" list`)
  const users = new Map<string, GatewayUser>()
  for (const row of rows as unknown[]) {
    if (typeof row !== 'object' || row === null) throw new Error(`gateway users: ${file} has a non-mapping entry`)
    const { name, password, role } = row as { name?: unknown; password?: unknown; role?: unknown }
    if (typeof name !== 'string' || typeof password !== 'string') {
      throw new Error(`gateway users: ${file} entries need string "name" and "password"`)
    }
    if (!isValidUsername(name)) {
      throw new Error(`gateway users: ${JSON.stringify(name)} is not a valid login name (a-z, 0-9, dot, dash, underscore; max 32)`)
    }
    if (role !== undefined && typeof role !== 'string') {
      throw new Error(`gateway users: ${JSON.stringify(name)} has a non-string "role"`)
    }
    if (role !== undefined && !isValidRole(role)) {
      throw new Error(`gateway users: ${JSON.stringify(role)} is not a valid role name (a-z, 0-9, dot, dash, underscore; max 32)`)
    }
    users.set(name, { name, password, ...role === undefined ? {} : { role } })
  }
  return users
}

/**
 * Read the user table. A missing file is an empty table, so the gateway can
 * start before anyone has been added.
 * @param file - absolute path of users.yaml.
 * @returns login name to row.
 */
export function loadUsers(file: string): Map<string, GatewayUser> {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map()
    throw new Error(`gateway users: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return parseUsers(content, file)
}

/**
 * Rewrite the whole table. Extracted so every writer emits the same shape: the
 * file is regenerated from the parsed rows on each change, so a hand-added
 * comment does not survive a write and the format cannot drift between the CLI
 * and the admin console.
 * @param file - absolute path of users.yaml.
 * @param users - the complete table to persist.
 */
export function writeUsers(file: string, users: ReadonlyMap<string, GatewayUser>): void {
  const rows = [...users.values()].sort((left, right) => left.name.localeCompare(right.name))
  const body = rows.map(user => (
    `  - name: ${user.name}\n    password: ${user.password}\n${user.role === undefined ? '' : `    role: ${user.role}\n`}`
  )).join('')
  writeFileSync(file, `# Gateway user table. Managed by \`bin.ts adduser\`; keep it out of git.\nusers:\n${body}`, { mode: 0o600 })
}

/**
 * Add or replace one user, preserving the rest of the table.
 *
 * This is the primitive the operator-side CLI writes through, and it carries no
 * admin check on purpose: `bin.ts adduser --role admin` is the recovery channel
 * that mints the first admin, and must keep working when no admin exists and
 * therefore nobody could authorize it. The console's own writer
 * (`applyUserRoleChange` in admin-authorization.ts) is the guarded path.
 * @param file - absolute path of users.yaml.
 * @param name - login name.
 * @param password - plaintext to hash.
 * @param role - entitlement role to set; omitted keeps whatever the row had.
 * @returns whether an existing row was replaced.
 */
export async function upsertUser(file: string, name: string, password: string, role?: string): Promise<boolean> {
  if (!isValidUsername(name)) {
    throw new Error(`gateway users: ${JSON.stringify(name)} is not a valid login name (a-z, 0-9, dot, dash, underscore; max 32)`)
  }
  if (role !== undefined && !isValidRole(role)) {
    throw new Error(`gateway users: ${JSON.stringify(role)} is not a valid role name (a-z, 0-9, dot, dash, underscore; max 32)`)
  }
  if (password.length < 8) throw new Error('gateway users: password must be at least 8 characters')
  const users = loadUsers(file)
  const previous = users.get(name)
  const replaced = previous !== undefined
  // A password reset must not silently drop the person's entitlement role.
  const kept = role ?? previous?.role
  users.set(name, { name, password: await hashPassword(password), ...kept === undefined ? {} : { role: kept } })
  writeUsers(file, users)
  return replaced
}
