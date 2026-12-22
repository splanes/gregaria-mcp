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


test('streams without arguments uses default stream types', async () => {
  const result = await executeCode("const a = await gregaria.activities.get('i1'); return (await a.streams()).time", async (path, args) => {
    if (path === 'activities.get') return { id: 'i1' }
    assert.deepEqual(args, ['i1'])
    return [{ type: 'time', data: [0, 1, 2] }]
  }, ['activities.get', 'activities.best', 'activities.getStreams'])
  assert.deepEqual(result, [0, 1, 2])
})
