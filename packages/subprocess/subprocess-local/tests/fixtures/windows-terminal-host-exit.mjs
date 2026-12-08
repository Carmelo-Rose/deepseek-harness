import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { LocalTerminalHandle } from '../../src/terminal.ts'

const { WindowsTerminal } = createRequire(import.meta.url)('node-pty/lib/windowsTerminal.js')

for (const hasIdentity of [false, true]) {
  let deferred = 0
  let nativeKills = 0
  let signals = 0
  const terminal = {
    pid: 123,
    _agent: { exitCode: undefined, kill() { nativeKills++ } },
    _close() {},
    _deferNoArgs() { deferred++ },
    kill(signal) { WindowsTerminal.prototype.kill.call(this, signal) },
    closeConptyResources() { WindowsTerminal.prototype.closeConptyResources.call(this) },
    waitForConptyClose() { return Promise.resolve() },
    onData() { return { dispose() {} } },
    onExit() { return { dispose() {} } },
    resume() {},
    pause() {},
  }
  const identity = { pid: 123, started: 'shell' }
  const inspector = {
    snapshot() { return { tree() { return hasIdentity ? [identity] : [] }, session() { return [] }, alive() { return false } } },
    isAlive() { return hasIdentity },
    signalProcess() { signals++ },
    signalGroup() {},
  }
  const handle = new LocalTerminalHandle(terminal, inspector, 10, 'win32')
  handle.terminateForHostExit()
  handle.terminateForHostExit()
  assert.equal(deferred, 0)
  assert.equal(nativeKills, 1)
  assert.equal(signals, hasIdentity ? 2 : 0)
}
console.log('UNREADY_HOST_EXIT_CLEANED')
