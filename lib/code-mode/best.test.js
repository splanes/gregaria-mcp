import test from 'node:test'
import assert from 'node:assert/strict'
import { bestEffortParams } from './best.js'
import { dispatch, operations } from './contract.js'
import { describe } from './describe.js'
import { executeCode } from './sandbox.js'

test('translates friendly metrics and units into Intervals search parameters', () => {
  assert.deepEqual(bestEffortParams('power', '5s', 3), { stream: 'watts', duration: 5, count: 3 })
  assert.deepEqual(bestEffortParams('speed', '5m', 2), { stream: 'velocity_smooth', duration: 300, count: 2 })
  assert.deepEqual(bestEffortParams('pace', '5km', 1), { stream: 'velocity_smooth', distance: 5000, count: 1 })
  assert.throws(() => bestEffortParams('power', '0s', 1))
  assert.throws(() => bestEffortParams('unknown', '5m', 1))
  assert.throws(() => bestEffortParams('power', '5', 1))
})

test('activity.best delegates the requested activity and returns Intervals results', async () => {
  const seen = []
  const result = await executeCode(`const activity = await gregaria.activities.get('i123'); return await activity.best('power', '5s', 3)`, async (path, args) => {
    seen.push([path, args])
    if (path === 'activities.get') return { id: 'i123' }
    return { efforts: [{ start_index: 10, end_index: 15 }] }
  }, Object.keys(operations))
  assert.deepEqual(seen, [['activities.get', ['i123']], ['activities.best', ['i123', 'power', '5s', 3]]])
  assert.deepEqual(result, { efforts: [{ start_index: 10, end_index: 15 }] })
  assert.match(describe('activity.best').example, /activity\.best/)
})

test('rejects invalid counts before calling Intervals', async () => {
  await assert.rejects(dispatch('activities.best', ['i123', 'power', '5s', 0], { apiKey: 'unused' }))
})

test('converts native speed into pace while retaining interval details', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ efforts: [{ average: 4, start_index: 3, end_index: 8 }] }), { status: 200 })
  try {
    const result = await dispatch('activities.best', ['i123', 'pace', '1km', 1], { apiKey: 'test' })
    assert.equal(result.unit, 's/km')
    assert.equal(result.efforts[0].value, 250)
    assert.equal(result.efforts[0].start_index, 3)
  } finally { globalThis.fetch = originalFetch }
})
