import test from 'node:test'
import assert from 'node:assert/strict'
import { executeCode } from './sandbox.js'

function pending() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('runs multiple asynchronous host calls', async () => {
  const result = await executeCode('const a = await gregaria.foo(2); return await gregaria.foo(a)', async (_, args) => {
    await new Promise(resolve => setTimeout(resolve, 5))
    return args[0] + 1
  }, ['foo'])
  assert.equal(result, 4)
})

test('does not expose host capabilities', async () => {
  assert.deepEqual(await executeCode('return [typeof process, typeof fetch, typeof require]', async () => null, []), ['undefined', 'undefined', 'undefined'])
})

test('propagates host errors', async () => {
  await assert.rejects(executeCode('return await gregaria.foo()', async () => { throw new Error('failed') }, ['foo']))
})


test('streams without arguments uses default stream types', async () => {
  const result = await executeCode("const a = await gregaria.activities.get('i1'); return (await a.streams()).time", async (path, args) => {
    if (path === 'activities.get') return { id: 'i1' }
    assert.deepEqual(args, ['i1'])
    return [{ type: 'time', data: [0, 1, 2] }]
  }, ['activities.get', 'activities.best', 'activities.getStreams'])
  assert.deepEqual(result, [0, 1, 2])
})

test('drains work started without await and returns null when the script returns undefined', async () => {
  const calls = []
  const first = pending()
  const started = pending()
  const execution = executeCode('gregaria.foo(1).then(() => gregaria.foo(2))', async (_, [value]) => {
    calls.push(value)
    if (value === 1) {
      started.resolve()
      await first.promise
    }
  }, ['foo'])

  await started.promise
  assert.deepEqual(calls, [1])
  const waiting = Symbol('waiting')
  const nextTurn = new Promise(resolve => setImmediate(() => resolve(waiting)))
  assert.equal(await Promise.race([execution, nextTurn]), waiting)
  first.resolve()

  assert.equal(await execution, null)
  assert.deepEqual(calls, [1, 2])
})

test('returns the main result when a detached host rejection goes unobserved', async () => {
  const calls = []
  const execution = executeCode("gregaria.foo('write'); return await gregaria.foo('read')", async (_, [operation]) => {
    calls.push(operation)
    if (operation === 'write') throw new Error('write failed')
    return 'success'
  }, ['foo'])
  assert.equal(await execution, 'success')
  assert.deepEqual(calls, ['write', 'read'])
})

test('a caught host rejection is an Error and can return a fallback', async () => {
  const execution = executeCode('try { await gregaria.foo() } catch (e) { return [e instanceof Error, e.message] }', () => {
    throw new Error('write failed')
  }, ['foo'])
  assert.deepEqual(await execution, [true, 'write failed'])
})

test('does not invoke queued host work after a main throw', async () => {
  await assert.rejects(
    executeCode('gregaria.foo(); throw new Error("main failure")', () => assert.fail('unexpected host call'), ['foo']),
    /main failure/,
  )
})

test('times out with pending host calls and safely ignores late settlements', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const started = pending()
  const lateSuccess = pending()
  const lateFailure = pending()
  const calls = []
  const execution = executeCode('gregaria.foo(1).then(() => gregaria.foo(3)); return gregaria.foo(2)', (_, [value]) => {
    calls.push(value)
    if (value === 1) return lateSuccess.promise
    started.resolve()
    return lateFailure.promise
  }, ['foo'])
  const outcome = assert.rejects(execution, /Execution timed out. Started host calls may still complete/)
  await started.promise
  t.mock.timers.tick(10000)
  await outcome

  lateSuccess.resolve('done')
  lateFailure.reject(new Error('late failure'))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [1, 2])
  assert.equal(await executeCode('return 42', () => assert.fail('unexpected host call'), []), 42)
})

test('skips queued host calls when the deadline expires before dispatch', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = []
  await assert.rejects(executeCode('gregaria.foo(1); return gregaria.foo(2)', (_, [value]) => {
    calls.push(value)
    t.mock.timers.setTime(10000)
  }, ['foo']), /Execution timed out/)
  assert.deepEqual(calls, [1])
})
