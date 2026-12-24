import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch } from './contract.js'

test('wellness write validates and forwards fields only when authorized', async () => {
  let request
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    request = { url: String(url), options }
    return new Response('{}', { status: 200 })
  }
  try {
    await assert.rejects(dispatch('wellness.update', ['2026-12-22', { notes: 'Tired' }], { apiKey: 'test' }), /authorization/)
    assert.equal(request, undefined)
    await dispatch('wellness.update', ['2026-12-22', { notes: 'Tired', fatigue: 3 }], { apiKey: 'test', allowWrites: true })
    assert.match(request.url, /athlete\/0\/wellness\/2026-12-22$/)
    assert.equal(request.options.method, 'PUT')
    assert.deepEqual(JSON.parse(request.options.body), { comments: 'Tired', fatigue: 3 })
    await dispatch('wellness.update', ['2026-12-22', { BedTime: '22:45', WakeTime: '06:30' }], { apiKey: 'test', allowWrites: true })
    assert.deepEqual(JSON.parse(request.options.body), { BedTime: '22:45', WakeTime: '06:30' })
    await dispatch('wellness.update', ['2026-12-22', { fatigue: 2, customFields: { hydrationLevel: 'good', BedTime: '22:45', WakeTime: '06:30', usedCompression: true } }], { apiKey: 'test', allowWrites: true })
    assert.deepEqual(JSON.parse(request.options.body), { fatigue: 2, hydrationLevel: 'good', BedTime: '22:45', WakeTime: '06:30', usedCompression: true })
    await assert.rejects(dispatch('wellness.update', ['2026-12-22', { BedTime: '22:30', customFields: { BedTime: '23:00' } }], { apiKey: 'test', allowWrites: true }), /Duplicate wellness field/)
    for (const key of ['BedTime', 'WakeTime', 'fatigue', 'comments', 'sleepSecs', 'readiness', 'hydration', '__proto__', 'constructor', 'access_token', 'apiKey']) {
      await assert.rejects(dispatch('wellness.update', ['2026-12-22', { customFields: { [key]: 'x' } }], { apiKey: 'test', allowWrites: true }))
    }
    await assert.rejects(dispatch('wellness.update', ['2026-12-22', { customFields: { readiness: { score: 4 } } }], { apiKey: 'test', allowWrites: true }))
    await assert.rejects(dispatch('wellness.update', ['2026-12-22', { customFields: {} }], { apiKey: 'test', allowWrites: true }))
    for (const value of ['6:30', '24:00', '12:60', 'noon']) {
      await assert.rejects(dispatch('wellness.update', ['2026-12-22', { BedTime: value }], { apiKey: 'test', allowWrites: true }))
      await assert.rejects(dispatch('wellness.update', ['2026-12-22', { WakeTime: value }], { apiKey: 'test', allowWrites: true }))
    }
    await assert.rejects(dispatch('wellness.update', ['2026-12-22', { fatigue: 9 }], { apiKey: 'test', allowWrites: true }))
  } finally { globalThis.fetch = original }
})

test('event create and update forward workout and return verification', async () => {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method, body: JSON.parse(options.body) })
    return new Response(JSON.stringify({ id: '123', workout_doc: { steps: [{ duration: 60, power: { units: '%ftp', value: 70 } }] } }), { status: 200 })
  }
  try {
    const event = { name: 'Intervals', workout_type: 'Ride', start_date: '2026-12-24', workout_doc: { steps: [{ duration: 60, power: { units: '%ftp', value: 70 } }] } }
    const context = { apiKey: 'test', allowWrites: true }
    const created = await dispatch('events.create', [event], context)
    const updated = await dispatch('events.update', [{ ...event, event_id: '123' }], context)
    assert.equal(created.verification.status, 'ok')
    assert.equal(updated.event.id, '123')
    assert.match(calls[0].url, /athlete\/0\/events$/)
    assert.equal(calls[0].method, 'POST')
    assert.match(calls[1].url, /athlete\/0\/events\/123$/)
    assert.equal(calls[1].method, 'PUT')
    assert.equal(calls[0].body.category, 'WORKOUT')
    assert.equal(calls[1].body.category, undefined)
    for (const call of calls) {
      assert.equal(call.body.type, 'Ride')
      assert.equal(call.body.start_date_local, '2026-12-24T00:00:00')
    }
    assert.equal(calls[1].body.description, '- 60s 70%')
    assert.equal(calls[1].body.workout_doc, undefined)
  } finally { globalThis.fetch = original }
})

test('list filters reject unsupported keys and ambiguous bounds before calling Intervals', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('[]'))
  const context = { apiKey: 'test' }
  for (const path of ['activities.list', 'wellness.list']) {
    await assert.rejects(dispatch(path, [{ start: '2026-12-20' }], context), /Provide start and end together/)
    await assert.rejects(dispatch(path, [{ end: '2026-12-22' }], context), /Provide start and end together/)
    await assert.rejects(dispatch(path, [{ start: '2026-12-20', end: '2026-12-22', days: 7 }], context), /either start and end or days/)
    await assert.rejects(dispatch(path, [{ start: '2026-12-22', end: '2026-12-20' }], context), /start must be on or before end/)
  }
  await assert.rejects(dispatch('wellness.list', [{ limit: 10 }], context), /Unrecognized key.*limit/)
  await assert.rejects(dispatch('events.list', [{ limit: 10 }], context), /Unrecognized key.*limit/)
  await assert.rejects(dispatch('events.list', [{ days: 7 }], context), /Unrecognized key.*days/)
  await assert.rejects(dispatch('events.list', [{ start: '2026-12-22', end: '2026-12-20' }], context), /start must be on or before end/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('list filters forward explicit date bounds and the activities limit', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('[]'))
  const context = { apiKey: 'test' }
  const range = { start: '2026-12-20', end: '2026-12-22', athleteId: 'i123' }
  await dispatch('activities.list', [{ ...range, limit: 10 }], context)
  await dispatch('wellness.list', [range], context)
  await dispatch('events.list', [range], context)
  const requests = fetch.mock.calls.map(({ arguments: [url] }) => new URL(url))

  assert.deepEqual(requests.map(r => r.pathname.split('/').slice(-3)), [
    ['athlete', 'i123', 'activities'], ['athlete', 'i123', 'wellness'], ['athlete', 'i123', 'events'],
  ])
  for (const request of requests) {
    assert.equal(request.searchParams.get('oldest'), range.start)
    assert.equal(request.searchParams.get('newest'), range.end)
  }
  assert.equal(requests[0].searchParams.get('limit'), '10')
})

test('activity writes forward metadata and map sample indices to Intervals fields', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))
  const context = { apiKey: 'test', allowWrites: true }
  await assert.rejects(dispatch('activities.updateInterval', ['i123', '-1', { startIndex: 10, endIndex: 10 }], context), /endIndex must be greater than startIndex/)
  assert.equal(fetch.mock.callCount(), 0)
  await dispatch('activities.update', ['i123', { name: 'Endurance ride', type: 'Ride' }], context)
  await dispatch('activities.updateInterval', ['i123', '-1', { startIndex: 0, endIndex: 50 }], context)

  const [[activityUrl, activity], [intervalUrl, interval]] = fetch.mock.calls.map(call => call.arguments)
  assert.match(String(activityUrl), /activity\/i123$/)
  assert.match(String(intervalUrl), /activity\/i123\/intervals\/-1$/)
  assert.equal(activity.method, 'PUT')
  assert.equal(interval.method, 'PUT')
  assert.deepEqual(JSON.parse(activity.body), { name: 'Endurance ride', type: 'Ride' })
  assert.deepEqual(JSON.parse(interval.body), { start_index: 0, end_index: 50 })
})
