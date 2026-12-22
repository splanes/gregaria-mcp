import { test } from "node:test"
import assert from "node:assert/strict"
import { handleAddOrUpdateEvent } from "./add-or-update-event.js"

const BASE_ARGS = { name: "Test", workout_type: "Ride" }

test("strict=true aborts without writing when description has warnings", async () => {
  let calls = 0
  const addOrUpdateEvent = async () => {
    calls++
    return { id: 1 }
  }

  const result = await handleAddOrUpdateEvent(
    { ...BASE_ARGS, description: "TEST A\n- 12m 104%\nRecuperacion\n- 30m 45-55%", strict: true },
    "fake-api-key",
    { addOrUpdateEvent }
  )

  assert.equal(result.aborted, true)
  assert.equal(result.warnings.length, 1)
  assert.equal(calls, 0, "must not call the API when aborting")
})

test("strict=false writes anyway and surfaces the same warnings plus verification", async () => {
  const addOrUpdateEvent = async () => ({
    id: 1,
    workout_doc: {
      duration: 2520,
      steps: [
        { duration: 720, power: { units: "power_zone", value: 1 } },
        { duration: 1800, power: { units: "pct_of_ftp", start: 45, end: 55 } },
      ],
    },
  })

  const result = await handleAddOrUpdateEvent(
    { ...BASE_ARGS, description: "TEST A\n- 12m 104%\nRecuperacion\n- 30m 45-55%", strict: false },
    "fake-api-key",
    { addOrUpdateEvent }
  )

  assert.equal(result.aborted, undefined)
  assert.equal(result.warnings.length, 1)
  assert.equal(result.verification.status, "mismatch")
  assert.ok(result.verification.issues.some((i) => i.type === "lost-power-target"))
  assert.equal(result.event.id, 1)
})

test("strict defaults to not aborting when omitted, even with warnings", async () => {
  let calls = 0
  const addOrUpdateEvent = async () => {
    calls++
    return { id: 1 }
  }

  const result = await handleAddOrUpdateEvent(
    { ...BASE_ARGS, description: "un 3' bajo" },
    "fake-api-key",
    { addOrUpdateEvent }
  )

  assert.equal(calls, 1)
  assert.equal(result.aborted, undefined)
  assert.equal(result.warnings.length, 1)
})

test("clean description with strict=true writes normally (no warnings to abort on)", async () => {
  const addOrUpdateEvent = async () => ({ id: 1, workout_doc: { duration: 60, steps: [{ duration: 60, power: { units: "pct_of_ftp", start: 100, end: 100 } }] } })

  const result = await handleAddOrUpdateEvent(
    { ...BASE_ARGS, description: "- 1m 100%", strict: true },
    "fake-api-key",
    { addOrUpdateEvent }
  )

  assert.equal(result.aborted, undefined)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.verification.status, "ok")
})

test("workout_doc given directly skips parsing/warnings entirely and is sent as its own field", async () => {
  let receivedEventData
  const addOrUpdateEvent = async (athleteId, apiKey, eventData) => {
    receivedEventData = eventData
    return { id: 1, workout_doc: eventData.workout_doc }
  }

  const doc = { steps: [{ duration: 60 }] }
  const result = await handleAddOrUpdateEvent(
    { ...BASE_ARGS, workout_doc: doc, strict: true },
    "fake-api-key",
    { addOrUpdateEvent }
  )

  assert.equal(receivedEventData.workout_doc, doc)
  assert.equal(receivedEventData.description, null)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.verification.status, "ok")
  assert.match(result.verification.message, /export and rendering are not verified/)
})

test("no description and no workout_doc (e.g. a plain note) verifies as ok with nothing to check", async () => {
  const addOrUpdateEvent = async () => ({ id: 1 })

  const result = await handleAddOrUpdateEvent(BASE_ARGS, "fake-api-key", { addOrUpdateEvent })

  assert.equal(result.warnings.length, 0)
  assert.equal(result.verification.status, "ok")
})


test("direct workout reports a missing or altered returned document", async () => {
  const args = { ...BASE_ARGS, workout_doc: { steps: [{ duration: 60, power: { units: "%ftp", value: 70 } }] } }
  const absent = await handleAddOrUpdateEvent(args, "key", { addOrUpdateEvent: async () => ({ id: 1 }) })
  assert.equal(absent.verification.status, "unverifiable")
  const altered = await handleAddOrUpdateEvent(args, "key", { addOrUpdateEvent: async () => ({ workout_doc: { steps: [{ duration: 60, power: { units: "%ftp", value: 50 } }] } }) })
  assert.equal(altered.verification.status, "mismatch")
  assert.equal(altered.verification.issues[0].path, "workout_doc.steps[0].power.value")
})

test("warns when power start and end describe a range rather than a ramp", async () => {
  const workout_doc = { steps: [{ duration: 600, power: { units: "%ftp", start: 50, end: 65 } }] }
  const result = await handleAddOrUpdateEvent({ ...BASE_ARGS, workout_doc }, "key", { addOrUpdateEvent: async (_, __, event) => event })
  assert.equal(result.warnings[0].type, "power-range-not-ramp")
})

test('structured update regenerates description so Intervals can rebuild the graph', async () => {
  const steps = [
    { duration: 480, ramp: true, power: { start: 52.17, end: 73.91, units: '%ftp' } },
    { duration: 480, power: { value: 86.96, units: '%ftp' } },
    { duration: 180, power: { value: 54.35, units: '%ftp' } },
    { duration: 480, power: { value: 90, units: '%ftp' } },
    { duration: 180, power: { value: 54.35, units: '%ftp' } },
    { duration: 480, power: { value: 93.04, units: '%ftp' } },
    { duration: 420, ramp: true, power: { start: 65.22, end: 43.48, units: '%ftp' } },
  ]
  let sent
  const result = await handleAddOrUpdateEvent({ ...BASE_ARGS, event_id: '172576961', workout_doc: { duration: 2700, steps } }, 'key', { addOrUpdateEvent: async (_, __, data) => { sent = data; return { workout_doc: { duration: 2700, steps } } } })
  assert.equal(sent.workout_doc, undefined)
  assert.match(sent.description, /480s ramp 52\.17-73\.91%/)
  assert.match(sent.description, /420s ramp 65\.22-43\.48%/)
  assert.equal(sent.start_date_local, undefined)
  assert.equal(result.verification.status, 'ok')
})

test('rejects unsupported structured updates before making a request', async () => {
  let called = false
  await assert.rejects(handleAddOrUpdateEvent({ ...BASE_ARGS, event_id: '1', workout_doc: { steps: [{ duration: 60, cadence: { value: 90 } }] } }, 'key', { addOrUpdateEvent: async () => { called = true } }), /explicit Intervals description/)
  assert.equal(called, false)
})
