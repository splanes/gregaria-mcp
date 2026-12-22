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
