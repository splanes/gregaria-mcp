import test from 'node:test'
import assert from 'node:assert/strict'
import { operations } from './contract.js'
import { describe } from './describe.js'

test('discovery expands one level at a time and links to activity instance methods', () => {
  const overview = describe()
  assert.deepEqual(overview.objects, ['athlete', 'activities', 'wellness', 'events', 'analysis'])
  assert.equal(overview.methods, undefined)
  assert.match(overview.executionFailure, /An error that escapes the script fails execute/)

  const activities = describe('activities')
  assert.deepEqual(activities.objects, ['activities.messages'])
  assert.ok(activities.methods.some(method => method.name === 'activities.updateInterval' && method.effect === 'write'))
  assert.ok(activities.methods.every(method => method.example === undefined && !method.name.startsWith('activities.messages.')))
  assert.deepEqual(describe('activities.messages').methods.map(method => method.name), ['activities.messages.list', 'activities.messages.add'])

  const activity = describe('activities.get')
  assert.deepEqual(activity.seeAlso, ['activity.best', 'activity.streams', 'activity.stats'])
  assert.deepEqual(describe('activity').methods.map(method => method.name), activity.seeAlso)
  assert.match(describe('activity.stats').example, /await gregaria\.activities\.get/)
})

test('leaves expose runnable examples and distinctions between list and write contracts', () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  for (const [path, operation] of Object.entries(operations)) {
    const method = describe(path)
    assert.equal(method.signature, operation.signature, path)
    assert.equal(method.effect, operation.write ? 'write' : 'read', path)
    assert.match(method.example, /return await gregaria\./, path)
    assert.doesNotThrow(() => new AsyncFunction('gregaria', method.example), path)
  }

  assert.match(describe('activities.list').signature, /limit\?: number/)
  assert.doesNotMatch(describe('wellness.list').signature, /limit/)
  assert.doesNotMatch(describe('events.list').signature, /days|limit/)
  assert.match(describe('activities.updateInterval').description, /negative ID/)
  assert.match(describe('activities.update').signature, /name\?.*description\?.*type\?/)
  assert.doesNotMatch(describe('events.create').signature, /event_id/)
  assert.match(describe('events.update').signature, /event_id: string \| number/)
  assert.match(describe('events.create').description, /sent directly/)
  assert.match(describe('events.update').description, /rebuilds the chart/)
})

test('unknown paths suggest completing the path, browsing its object, or starting at the root', () => {
  assert.throws(() => describe('activities.updateInter'), /Try activities\.updateInterval/)
  assert.throws(() => describe('events.edits'), /describe\(\{ path: "events" \}\)/)
  assert.throws(() => describe('unknown'), /Try describe\(\)/)
  assert.throws(() => describe('toString'), /Unknown API path/)
})
