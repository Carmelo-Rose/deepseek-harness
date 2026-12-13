const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const workerThreads = require('node:worker_threads')
const OriginalWorker = workerThreads.Worker
let worker
class FakeWorker extends EventEmitter {
  constructor() { super(); worker = this }
  terminate() {
    if (this.syncFailure) throw this.syncFailure
    return this.failure ? Promise.reject(this.failure) : Promise.resolve(1)
  }
}
workerThreads.Worker = FakeWorker
const { ConoutConnection } = require('node-pty/lib/windowsConoutConnection.js')

async function verify() {
  const premature = new ConoutConnection('premature', true)
  worker.emit('message', 1)
  premature.dispose()
  worker.emit('exit', 23)
  await assert.rejects(premature.waitForClose(), /exited unexpectedly \(code 23\)/)
  clearTimeout(premature._drainTimeout)

  const requested = new ConoutConnection('requested', true)
  worker.emit('message', 1)
  requested.dispose()
  clearTimeout(requested._drainTimeout)
  const terminating = requested._destroySocket()
  worker.emit('exit', 1)
  await terminating
  await requested.waitForClose()

  const abnormal = new ConoutConnection('abnormal', true)
  worker.emit('message', 1)
  abnormal.dispose()
  clearTimeout(abnormal._drainTimeout)
  const stopping = abnormal._destroySocket()
  worker.emit('exit', 23)
  await stopping
  await assert.rejects(abnormal.waitForClose(), /exited unexpectedly \(code 23\)/)

  const failed = new ConoutConnection('failed', true)
  worker.emit('message', 1)
  failed.dispose()
  clearTimeout(failed._drainTimeout)
  worker.failure = new Error('terminate failed')
  await failed._destroySocket()
  await assert.rejects(failed.waitForClose(), /terminate failed/)

  const thrown = new ConoutConnection('thrown', true)
  worker.emit('message', 1)
  thrown.dispose()
  clearTimeout(thrown._drainTimeout)
  worker.syncFailure = new Error('terminate threw')
  await thrown._destroySocket()
  await assert.rejects(thrown.waitForClose(), /terminate threw/)
}

verify().then(() => { console.log('CONPTY_WORKER_EXIT_CHECKED') }).catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => { workerThreads.Worker = OriginalWorker })
