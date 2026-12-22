import test from 'node:test'
import assert from 'node:assert/strict'
import { describe } from './describe.js'
import { dispatch, operations } from './contract.js'
import { executeCode } from './sandbox.js'
import { registerCodeModeTools } from './mcp.js'

test('discovery and sandbox invoke an authenticated host client', async () => {
  assert.ok(describe().objects.includes('athlete'))
  const original = globalThis.fetch
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    return new Response(JSON.stringify({ name: 'Test athlete' }), { status: 200 })
  }
  try {
    const result = await executeCode('return await gregaria.athlete.get()', (path, args) => dispatch(path, args, { apiKey: 'test-token' }), Object.keys(operations))
    assert.equal(result.name, 'Test athlete')
  } finally {
    globalThis.fetch = original
  }
})

test('writes require explicit host authorization', async () => {
  await assert.rejects(() => dispatch('wellness.update', ['2026-12-22', { comments: 'note' }], { apiKey: 'test-token' }), /authorization/)
})

test('MCP execute creates and updates workouts via sandbox and simulated Intervals', async () => {
  const callbacks = {}
  registerCodeModeTools({ tool(name, _description, _schema, callback) { callbacks[name] = callback } })
  const original = globalThis.fetch
  const previous = process.env.GREGARIA_CODE_MODE_ALLOW_WRITES
  delete process.env.GREGARIA_CODE_MODE_ALLOW_WRITES
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method })
    return new Response(JSON.stringify({ id: '123', workout_doc: { steps: [] } }), { status: 200 })
  }
  try {
    const code = `const event = { name: 'Intervals', workout_type: 'Ride', start_date: '2026-12-24', workout_doc: { steps: [{ duration: 60, power: { units: '%ftp', value: 70 } }] } }; const created = await gregaria.events.create(event); const updated = await gregaria.events.update({ ...event, event_id: '123' }); return [created.event.id, updated.event.id];`
    const result = await callbacks.execute({ code }, { authInfo: { extra: { apiKey: 'test-token' } } })
    assert.equal(result.isError, undefined)
    assert.deepEqual(JSON.parse(result.content[0].text), ['123', '123'])
    assert.deepEqual(calls.map(c => c.method), ['POST', 'PUT'])
  } finally {
    globalThis.fetch = original
    if (previous === undefined) delete process.env.GREGARIA_CODE_MODE_ALLOW_WRITES
    else process.env.GREGARIA_CODE_MODE_ALLOW_WRITES = previous
  }
})

test('Code Mode analyzes complete streams and obtains native stats for a selected range', async () => {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    const u = new URL(url)
    calls.push(u.pathname)
    if (u.pathname.endsWith('/streams')) {
      assert.equal(u.searchParams.get('types'), 'time,heartrate')
      return new Response(JSON.stringify([
        { type: 'time', data: Array.from({ length: 7200 }, (_, i) => i < 100 ? i : i + 180) },
        { type: 'heartrate', data: Array.from({ length: 7200 }, (_, i) => i < 100 ? 120 : 180) },
      ]))
    }
    if (u.pathname.endsWith('/interval-stats')) {
      assert.equal(u.searchParams.get('start_index'), '100')
      assert.equal(u.searchParams.get('end_index'), '7100')
      return new Response(JSON.stringify({ average_heartrate: 180, weighted_average_watts: 236 }))
    }
    return new Response(JSON.stringify({ id: 'i123' }))
  }
  try {
    const code = `const a = await gregaria.activities.get('i123');
      const s = await a.streams(['time', 'heartrate']);
      const first = s.time.findIndex((t, i) => i > 0 && t - s.time[i - 1] > 60);
      const stats = await a.stats(first, 7100);
      return { length: s.time.length, first, gap: s.time[first] - s.time[first - 1], hr: s.heartrate[7100], np: stats.weighted_average_watts };`
    const result = await executeCode(code, (path, args) => dispatch(path, args, { apiKey: 'test-token' }), Object.keys(operations))
    assert.deepEqual(result, { length: 7200, first: 100, gap: 181, hr: 180, np: 236 })
    assert.equal(calls.length, 3)
  } finally { globalThis.fetch = original }
})
