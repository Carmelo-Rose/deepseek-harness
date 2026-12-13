const assert = require('node:assert/strict')
const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent.js')
const { WindowsTerminal } = require('node-pty/lib/windowsTerminal.js')

function verify(phase, failNative) {
  let nativeCalls = 0
  let disposals = 0
  let reported
  const nativeError = new Error('native close failed')
  const agent = {
    _pendingPtyInfo: { pty: 123, commandLine: '', cwd: '', env: [] },
    _clearConnectionTimeout() {},
    _pty: 123,
    _useConptyDll: true,
    _ptyNative: { kill() { nativeCalls++; if (failNative) throw nativeError } },
    _conoutSocketWorker: { dispose() { disposals++ } },
    _inSocket: { destroy() {} },
    _outSocket: { destroy() {}, on() {} },
    _onError: { fire() { try { WindowsTerminal.prototype.closeConptyResources.call(terminal) } catch (error) { reported = error } } },
    _closePtyOnce() { return WindowsPtyAgent.prototype._closePtyOnce.call(this) },
    kill() { return WindowsPtyAgent.prototype.kill.call(this) },
  }
  const terminal = { _agent: agent, _close() {} }
  if (phase === 'timeout') WindowsPtyAgent.prototype._failPtyConnection.call(agent, new Error('timeout'))
  else WindowsPtyAgent.prototype._completePtyConnection.call(agent)
  assert.equal(nativeCalls, 1)
  assert.equal(reported, failNative ? nativeError : undefined)
  assert.ok(disposals > 0)
  if (failNative) assert.throws(() => { WindowsTerminal.prototype.closeConptyResources.call(terminal) }, error => error === nativeError)
  else WindowsTerminal.prototype.closeConptyResources.call(terminal)
  assert.equal(nativeCalls, 1)
}

for (const phase of ['timeout', 'connect']) {
  verify(phase, false)
  verify(phase, true)
}
console.log('CONPTY_NATIVE_CLOSED_ONCE')
