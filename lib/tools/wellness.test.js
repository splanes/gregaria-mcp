import { test } from "node:test"
import assert from "node:assert/strict"
import { z } from "zod"
import { registerWellnessTools } from "./wellness.js"

function setup() {
  const registered = new Map()
  let saved
  const server = {
    tool(name, description, schema, handler) {
      registered.set(name, { description, schema, handler })
    },
  }
  registerWellnessTools(server, {
    updateWellness: async (...args) => {
      saved = args
      return { ok: true }
    },
  })
  return { registered, getSaved: () => saved }
}

test("update_wellness accepts HH:mm BedTime and WakeTime and sends them through", async () => {
  const { registered, getSaved } = setup()
  const tool = registered.get("update_wellness")
  const args = z.object(tool.schema).parse({ BedTime: "22:45", WakeTime: "06:30" })

  await tool.handler(args, { authInfo: { extra: { apiKey: "test-key" } } })

  const [athleteId, apiKey, date, fields] = getSaved()
  assert.equal(athleteId, "0")
  assert.equal(apiKey, "test-key")
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual({ ...fields }, { BedTime: "22:45", WakeTime: "06:30" })
})

test("BedTime and WakeTime are optional and validated as 24-hour HH:mm", () => {
  const { registered } = setup()
  const schema = z.object(registered.get("update_wellness").schema)

  assert.deepEqual(schema.parse({}), {})
  for (const invalid of ["6:30", "24:00", "12:60", "noon"]) {
    assert.equal(schema.safeParse({ BedTime: invalid }).success, false, `BedTime ${invalid} should be rejected`)
    assert.equal(schema.safeParse({ WakeTime: invalid }).success, false, `WakeTime ${invalid} should be rejected`)
  }
})

test("customFields flatten primitive values and reject collisions and reserved keys", async () => {
  const { registered, getSaved } = setup()
  const tool = registered.get("update_wellness")
  const schema = z.object(tool.schema)
  const args = schema.parse({ customFields: { hydrationLevel: "good", bedtime: "22:45", waketime: "06:30", usedCompression: true } })

  await tool.handler(args, { authInfo: { extra: { apiKey: "test-key" } } })
  assert.deepEqual({ ...getSaved()[3] }, { hydrationLevel: "good", bedtime: "22:45", waketime: "06:30", usedCompression: true })
  for (const key of ["fatigue", "comments", "sleepSecs", "readiness", "hydration", "BedTime", "WakeTime", "constructor", "password", "apiKey"]) {
    assert.equal(schema.safeParse({ customFields: { [key]: "x" } }).success, false, `${key} should be rejected`)
  }
  const proto = schema.parse({ customFields: JSON.parse('{"__proto__":"x"}') })
  assert.deepEqual({ ...proto.customFields }, {})
  assert.equal(schema.safeParse({ customFields: { nested: { value: 1 } } }).success, false)
  assert.equal(schema.safeParse({ customFields: {} }).success, true)
})
