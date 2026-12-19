import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import type * as NodePty from 'node-pty'
import LocalSubprocessRuntime from '../../src/index.ts'

const cwd = process.argv[2]
if (cwd === undefined) throw new Error('missing terminal working directory')
const ptyModule = createRequire(import.meta.url)('node-pty') as { spawn: typeof NodePty.spawn }
const spawn = ptyModule.spawn
const workers: Array<{ closed: boolean }> = []
ptyModule.spawn = (...args) => {
  const pty = spawn(...args)
  if (pty.waitForConptyClose === undefined) throw new Error('missing ConPTY close observation')
  const worker = { closed: false }
  workers.push(worker)
  void pty.waitForConptyClose().then(() => { worker.closed = true })
  return pty
}
const ctx = new Context()
const fiber = await ctx.plugin(LocalSubprocessRuntime)
try {
  for (const text of ['', 'terminal-tail', `${'z'.repeat(200_000)}WINDOWS_TERMINAL_TAIL`]) {
    let source: string
    if (text.length > 100_000) source = 'process.stdout.write("z".repeat(200000) + "WINDOWS_TERMINAL_TAIL")'
    else if (text === '') source = ''
    else source = `process.stdout.write(${JSON.stringify(text)})`
    const handle = await ctx.subprocess.spawnTerminal({
      argv: [process.execPath, '-e', source],
      cwd,
      rows: 24,
      cols: 80,
      terminalType: 'xterm-256color',
      graceMs: 200,
    })
    let output = ''
    handle.output.on('data', (chunk: Buffer) => { output += chunk.toString() })
    const outcome = await handle.done
    if (outcome.exitCode !== 0 || outcome.signal !== null) throw new Error('terminal exited unexpectedly')
    if (text === 'terminal-tail' && !output.includes(text)) throw new Error('terminal output was lost')
    if (text.length > 100_000) {
      if ((output.match(/z/g) ?? []).length !== 200_000 || !output.includes('WINDOWS_TERMINAL_TAIL')) {
        throw new Error('terminal output was truncated')
      }
    }
    await handle.terminate()
    if (workers.at(-1)?.closed !== true) throw new Error('terminal worker remained active after terminate')
  }
  const active = await ctx.subprocess.spawnTerminal({
    argv: [process.execPath, '-e', 'console.log("TERMINAL_READY"); setInterval(() => {}, 1000)'],
    cwd,
    rows: 24,
    cols: 80,
    terminalType: 'xterm-256color',
    graceMs: 200,
  })
  const ready = Promise.withResolvers<undefined>()
  let output = ''
  active.output.on('data', (chunk: Buffer) => {
    output += chunk.toString()
    if (output.includes('TERMINAL_READY')) ready.resolve(undefined)
  })
  await ready.promise
  const first = active.terminate()
  const second = active.terminate()
  if (first !== second) throw new Error('concurrent terminal cleanup did not share ownership')
  await first
  await active.done
  if (workers.at(-1)?.closed !== true) throw new Error('active terminal worker remained after terminate')
} finally {
  await fiber.dispose()
  ptyModule.spawn = spawn
}
console.log('WINDOWS_TERMINALS_CLEANED')
