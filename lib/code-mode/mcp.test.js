import test from 'node:test'
import assert from 'node:assert/strict'
import { registerCodeModeTools } from './mcp.js'

function execute(code) {
  const tools = {}
  registerCodeModeTools({ tool: (name, _description, _args, handler) => { tools[name] = handler } })
  return tools.execute({ code }, { authInfo: { extra: { apiKey: 'sensitive-key' } } })
}

function blocks(response) {
  return response.content.map(({ text }) => JSON.parse(text))
}

test('validation can be caught and returns a separate sanitized write report', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('validation sent a request'))
  const response = await execute(`
    try {
      await gregaria.activities.messages.add('private-id', '')
    } catch (e) {
      return { caught: e instanceof Error, hasMessage: Boolean(e.message) }
    }
  `)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(response.isError, undefined)
  assert.deepEqual(blocks(response), [
    { caught: true, hasMessage: true },
    { writes: [{ operation: 'activities.messages.add', status: 'error', acknowledged: 0, uncertain: 0 }] },
  ])
})

test('allSettled preserves JavaScript results and reports writes in start order', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', url => url.pathname.includes('good')
    ? Response.json({ updated: true })
    : new Response(null, { status: 422 }))
  const response = await execute(`
    const results = await Promise.allSettled([
      gregaria.activities.update('good', { description: 'private workout' }),
      gregaria.activities.messages.add('bad', 'private message'),
    ]);
    return results.map(result => result.status);
  `)
  assert.equal(response.isError, undefined)
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(blocks(response), [
    ['fulfilled', 'rejected'],
    { writes: [
      { operation: 'activities.update', status: 'success', acknowledged: 1, uncertain: 0 },
      { operation: 'activities.messages.add', status: 'uncertain', acknowledged: 0, uncertain: 1 },
    ] },
  ])
})

test('main throw blocks queued writes and preserves prior acknowledged effects', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => new Response(null, { status: 204 }))
  const before = await execute("gregaria.activities.delete('private'); throw new Error('before')")
  assert.equal(before.isError, true)
  assert.equal(before.content.length, 1)
  assert.equal(fetch.mock.callCount(), 0)

  const after = await execute(`
    await gregaria.activities.delete('private');
    gregaria.activities.delete('queued');
    throw new Error('after')
  `)
  assert.equal(after.isError, true)
  assert.match(after.content[0].text, /after/)
  assert.deepEqual(JSON.parse(after.content[1].text), {
    writes: [{ operation: 'activities.delete', status: 'success', acknowledged: 1, uncertain: 0 }],
  })
  assert.equal(fetch.mock.callCount(), 1)
})

test('partial outcome of a multi-request write reports both acknowledged and uncertain requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', (url, init) => {
    if (init.method === 'GET') return Response.json([{ id: 'first' }, { id: 'second' }])
    if (url.pathname.endsWith('/first')) return new Response(null, { status: 204 })
    throw new Error('sensitive network details')
  })
  const response = await execute(`
    const outcome = await gregaria.events.deleteByDateRange({ start: '2026-12-01', end: '2026-12-02' });
    return outcome.deletedCount
  `)
  assert.equal(response.isError, undefined)
  assert.equal(fetch.mock.callCount(), 3)
  assert.deepEqual(blocks(response), [
    1,
    { writes: [{ operation: 'events.deleteByDateRange', status: 'uncertain', acknowledged: 1, uncertain: 1 }] },
  ])
})

test('response parsing and script serialization failures retain acknowledged write effects', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => new Response('malformed JSON'))
  const parsing = await execute("await gregaria.activities.delete('first')")
  assert.equal(parsing.isError, true)
  assert.deepEqual(JSON.parse(parsing.content[1].text), {
    writes: [{ operation: 'activities.delete', status: 'partial', acknowledged: 1, uncertain: 0 }],
  })

  fetch.mock.mockImplementation(() => new Response(null, { status: 204 }))
  const serialization = await execute("await gregaria.activities.delete('second'); return 1n")
  assert.equal(serialization.isError, true)
  assert.deepEqual(JSON.parse(serialization.content[1].text), {
    writes: [{ operation: 'activities.delete', status: 'success', acknowledged: 1, uncertain: 0 }],
  })
})

test('timeout reports only the pending HTTP write and blocks sending the queued write', async t => {
  const now = Date.now() + 1000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  let acknowledge
  let started
  const startedPromise = new Promise(resolve => { started = resolve })
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    started()
    return new Promise(resolve => { acknowledge = resolve })
  })
  const execution = execute(`
    await Promise.all([gregaria.activities.delete('pending'), gregaria.activities.delete('queued')])
  `)
  await startedPromise
  t.mock.timers.tick(10000)
  const response = await execution
  assert.equal(response.isError, true)
  assert.match(response.content[0].text, /timed out/)
  assert.deepEqual(JSON.parse(response.content[1].text), {
    writes: [
      { operation: 'activities.delete', status: 'uncertain', acknowledged: 0, uncertain: 1 },
      { operation: 'activities.delete', status: 'error', acknowledged: 0, uncertain: 0 },
    ],
  })
  acknowledge(new Response(null, { status: 204 }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fetch.mock.callCount(), 1)
})
