import test from 'node:test'
import assert from 'node:assert/strict'
import { executeCode } from './sandbox.js'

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
