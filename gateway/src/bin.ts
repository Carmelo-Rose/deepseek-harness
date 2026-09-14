/**
 * Entry point for the DSH LAN multi-tenant gateway.
 *
 *   node --import tsx/esm gateway/src/bin.ts serve
 *   node --import tsx/esm gateway/src/bin.ts adduser <name> [password] [--role <role>]
 *   node --import tsx/esm gateway/src/bin.ts users
 *
 * WHAT THIS IS. One `dsh web` process per logged-in user, each with its own
 * DSH_HOME under the tenant root. Sessions, workspaces, settings and
 * attachments are isolated because the processes are; the harness is unmodified.
 *
 * WHAT THIS IS NOT. A security boundary. Every backend runs as the SAME Windows
 * account, and the Windows ACL sandbox restricts writes, not reads. A user who
 * asks their agent to read another tenant's directory will succeed. API keys are
 * inherited from this process's environment and are readable by every agent, so
 * usage cannot be attributed per person. Real isolation needs one Windows account
 * per user plus CreateProcessAsUser; supervisor.ts is where that would go.
 *
 * Traffic is plain HTTP: cookies and prompts cross the LAN in the clear.
 */

import { createInterface } from 'node:readline/promises'
import { loadGatewayConfig } from './config.ts'
import { Gateway } from './server.ts'
import { loadOrCreateSecret } from './session-cookie.ts'
import { loadUsers, upsertUser } from './users.ts'

const USAGE = `dsh gateway

  serve                      run the gateway (default)
  adduser <name> [password] [--role <role>]
                             add or reset a user in users.yaml; --role sets the
                             entitlement role, and is how the first admin is
                             created, since the admin console cannot mint one
                             before any admin exists
  users                      list the configured login names
`

async function promptPassword(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    // Echoed: this is an operator-side admin command, not a login prompt.
    return (await rl.question('password (visible as you type): ')).trim()
  } finally {
    rl.close()
  }
}

/** `adduser` positionals with `--role <role>` / `--role=<role>` lifted out. */
function takeRoleFlag(args: readonly string[]): { positionals: string[]; role?: string } {
  const positionals: string[] = []
  let role: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === undefined) continue
    if (arg === '--role') {
      const value = args[index + 1]
      if (value === undefined) throw new Error('gateway: --role needs a role name')
      role = value
      index += 1
      continue
    }
    if (arg.startsWith('--role=')) {
      role = arg.slice('--role='.length)
      continue
    }
    positionals.push(arg)
  }
  return { positionals, ...role === undefined ? {} : { role } }
}

async function adduser(args: readonly string[]): Promise<number> {
  const config = loadGatewayConfig()
  const { positionals, role } = takeRoleFlag(args)
  const name = positionals[0]
  if (name === undefined) {
    process.stderr.write('gateway: adduser needs a login name\n')
    return 2
  }
  const password = positionals[1] ?? await promptPassword()
  const replaced = await upsertUser(config.usersFile, name, password, role)
  process.stdout.write(`gateway: ${replaced ? 'reset password for' : 'added'} ${name} in ${config.usersFile}\n`)
  if (role !== undefined) {
    const admin = config.adminRoles.includes(role) ? ' (an admin role: they may use /__gw/admin)' : ''
    process.stdout.write(`gateway: their entitlement role is ${role}${admin}\n`)
  }
  process.stdout.write(`gateway: their home will be ${config.tenantRoot}\\${name}\n`)
  return 0
}

function listUsers(): number {
  const config = loadGatewayConfig()
  const users = loadUsers(config.usersFile)
  if (users.size === 0) {
    process.stdout.write(`gateway: no users yet in ${config.usersFile}; run "adduser <name>"\n`)
    return 0
  }
  for (const name of [...users.keys()].sort()) process.stdout.write(`${name}\n`)
  return 0
}

async function serve(): Promise<number> {
  const config = loadGatewayConfig()
  const secret = loadOrCreateSecret(config.secretFile)
  const users = loadUsers(config.usersFile)
  if (users.size === 0) {
    process.stderr.write(`gateway: warning — no users in ${config.usersFile}; nobody can sign in yet\n`)
  }
  const gateway = new Gateway(config, secret)
  await gateway.listen()
  const shown = config.listenHost === '0.0.0.0' ? 'this machine\'s LAN address' : config.listenHost
  process.stdout.write(`gateway: listening on http://${config.listenHost}:${String(config.listenPort)} (share ${shown}:${String(config.listenPort)})\n`)
  process.stdout.write(`gateway: tenants under ${config.tenantRoot}; ${String(users.size)} user(s) configured\n`)
  process.stdout.write(`gateway: backends run from ${config.repoRoot} on 127.0.0.1:${String(config.basePort)}+\n`)
  process.stdout.write('gateway: convenience isolation only — one Windows account backs every tenant; see gateway/src/bin.ts\n')
  const stop = (signal: string): void => {
    process.stdout.write(`\ngateway: ${signal} received, stopping backends\n`)
    gateway.close()
    process.exit(0)
  }
  process.on('SIGINT', () => { stop('SIGINT') })
  process.on('SIGTERM', () => { stop('SIGTERM') })
  // The listener keeps the process alive.
  return new Promise<number>(() => {})
}

async function main(): Promise<number> {
  const [command = 'serve', ...args] = process.argv.slice(2)
  switch (command) {
    case 'serve': return serve()
    case 'adduser': return adduser(args)
    case 'users': return listUsers()
    case '--help': case '-h': case 'help':
      process.stdout.write(USAGE)
      return 0
    default:
      process.stderr.write(`gateway: unknown command ${JSON.stringify(command)}\n\n${USAGE}`)
      return 2
  }
}

main().then((code) => {
  process.exitCode = code
}, (error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
