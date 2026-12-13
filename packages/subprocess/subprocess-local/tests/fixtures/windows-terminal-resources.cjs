const assert = require('node:assert/strict')
const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent.js')

async function verify(failed) {
  const worker = Promise.withResolvers()
  const input = Promise.withResolvers()
  const output = Promise.withResolvers()
  let inputDestroyed = 0
  let outputDestroyed = 0
  const agent = {
    _conoutSocketWorker: { waitForClose: () => worker.promise },
    _inSocket: { destroy() { inputDestroyed++ } },
    _outSocket: { destroy() { outputDestroyed++ } },
    _inSocketClosed: input.promise,
    _outSocketClosed: output.promise,
  }
  let settled = false
  let reason
  const done = WindowsPtyAgent.prototype.waitForConptyClose.call(agent).then(
    () => { settled = true },
    error => { settled = true; reason = error },
  )
  const error = new Error('worker failed')
  if (failed) worker.reject(error)
  else worker.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(inputDestroyed, 1)
  assert.equal(outputDestroyed, 1)
  assert.equal(settled, false)
  input.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  output.resolve()
  await done
  assert.equal(settled, true)
  assert.equal(reason, failed ? error : undefined)
}

verify(false).then(() => verify(true)).then(() => {
  console.log('CONPTY_RESOURCES_CLOSED')
}).catch(error => { console.error(error); process.exitCode = 1 })
