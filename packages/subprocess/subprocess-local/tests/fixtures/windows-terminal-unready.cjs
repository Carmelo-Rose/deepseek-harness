const assert = require('node:assert/strict')
const { WindowsTerminal } = require('node-pty/lib/windowsTerminal.js')

let killed = 0
let closed = 0
let deferred = 0
const terminal = {
  _agent: { exitCode: 0, kill() { killed++ } },
  _close() { closed++ },
  _deferNoArgs() { deferred++ },
  closeConptyResources() { WindowsTerminal.prototype.closeConptyResources.call(this) },
}
WindowsTerminal.prototype.kill.call(terminal)
assert.equal(killed, 1)
assert.equal(closed, 1)
assert.equal(deferred, 0)
terminal._agent.exitCode = undefined
WindowsTerminal.prototype.kill.call(terminal)
assert.equal(killed, 1)
assert.equal(deferred, 1)
const goneWithoutExit = {
  _agent: { exitCode: undefined, kill() { killed++ } },
  _close() { closed++ },
  _deferNoArgs() { throw new Error('cleanup cannot wait for output') },
}
WindowsTerminal.prototype.closeConptyResources.call(goneWithoutExit)
WindowsTerminal.prototype.closeConptyResources.call(goneWithoutExit)
assert.equal(killed, 2)
assert.equal(closed, 2)
console.log('UNREADY_TERMINAL_CLEANED')
