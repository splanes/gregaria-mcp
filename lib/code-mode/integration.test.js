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

test('MCP exposes only describe and execute', async () => {
  const { registerTools } = await import('../tools/index.js')
  const names = []
  registerTools({ tool(name) { names.push(name) } })
  assert.deepEqual(names, ['describe', 'execute'])
})

test('sport settings are read and patched with athlete scope', async () => {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options.method, body: options.body && JSON.parse(options.body) })
    return new Response(JSON.stringify(options.method === 'GET' ? { id: 321 } : { ftp: 230 }))
  }
  try {
    const context = { apiKey: 'test', allowWrites: true }
    await dispatch('athlete.updateSportSettings', ['Ride', { ftp: 230 }, { athleteId: 'i123' }], context)
    assert.match(requests[0].url, /athlete\/i123\/sport-settings\/Ride$/)
    assert.match(requests[1].url, /athlete\/i123\/sport-settings\/321$/)
    assert.equal(requests[1].method, 'PUT')
    assert.deepEqual(requests[1].body, { ftp: 230 })
    await assert.rejects(dispatch('athlete.updateSportSettings', ['Ride', { ftp: 230 }], { apiKey: 'test' }), /authorization/)
  } finally { globalThis.fetch = original }
})

test('fitness and curve options are forwarded', async () => {
  const original = globalThis.fetch
  const urls = []
  globalThis.fetch = async url => { urls.push(new URL(url)); return new Response('[]') }
  try {
    await dispatch('athlete.getPowerCurve', [{ period: '90d', type: 'Run', athleteId: 'i123' }], { apiKey: 'test' })
    assert.match(urls[0].pathname, /athlete\/i123\/power-curves/)
    assert.equal(urls[0].searchParams.get('curves'), '90d')
    assert.equal(urls[0].searchParams.get('type'), 'Run')
    await dispatch('athlete.getFitness', [{ days: 10 }], { apiKey: 'test' })
    assert.ok(urls[1].searchParams.has('oldest'))
  } finally { globalThis.fetch = original }
})

test('delete-by-range rejects reversed dates and deletes only events returned for the range', async () => {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options.method })
    return new Response(JSON.stringify(options.method === 'GET' ? [{ id: 1 }, { id: 2 }] : {}))
  }
  try {
    const context = { apiKey: 'test', allowWrites: true }
    await assert.rejects(dispatch('events.deleteByDateRange', [{ start: '2026-12-22', end: '2026-12-20' }], context))
    assert.equal(requests.length, 0)
    const result = await dispatch('events.deleteByDateRange', [{ start: '2026-12-20', end: '2026-12-22', athleteId: 'i123' }], context)
    assert.equal(result.deletedCount, 2)
    assert.match(requests[0].url, /athlete\/i123\/events\?oldest=2026-12-20&newest=2026-12-22/)
    assert.deepEqual(requests.map(r => r.method), ['GET', 'DELETE', 'DELETE'])
  } finally { globalThis.fetch = original }
})

test('MCP execute sends local sleep times unchanged to Intervals and reads them back', async t => {
  const callbacks = {}
  registerCodeModeTools({ tool(name, _description, _schema, callback) { callbacks[name] = callback } })
  let saved
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname
    if (options.method === 'PUT') {
      assert.match(path, /\/athlete\/0\/wellness\/2026-12-23$/)
      saved = JSON.parse(options.body)
      return Response.json(saved)
    }
    assert.match(path, /\/athlete\/0\/wellness$/)
    return Response.json([{ id: '2026-12-23', ...saved }])
  })
  const code = `
    const date = '2026-12-23'
    await gregaria.wellness.update(date, { BedTime: '22:30', WakeTime: '06:30' })
    const [day] = await gregaria.wellness.list({ start: date, end: date })
    return [day.BedTime, day.WakeTime]
  `
  const result = await callbacks.execute({ code }, { authInfo: { extra: { apiKey: 'test-token' } } })
  assert.equal(result.isError, undefined, result.content[0].text)
  assert.equal(fetchMock.mock.callCount(), 2)
  assert.deepEqual(saved, { BedTime: '22:30', WakeTime: '06:30' })
  assert.deepEqual(JSON.parse(result.content[0].text), ['22:30', '06:30'])
})
