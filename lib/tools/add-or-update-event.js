// Core logic for the add_or_update_event tool, split out from events.js so
// it's testable without a network call: pass a stub `addOrUpdateEvent` to
// avoid hitting Intervals.icu.
import { format } from "date-fns"
import { addOrUpdateEvent as addOrUpdateEventApi } from "../intervals/index.js"
import { resolveAthleteId } from "./shared.js"
import { parseWorkoutText, verifyWorkoutDoc } from "../workout-text.js"

const dateStr = () => format(new Date(), "yyyy-MM-dd")

function verifyDirectWorkout(requested, actual) {
  if (!actual || typeof actual !== "object") {
    return { status: "unverifiable", issues: [], message: "Intervals did not return workout_doc; the saved workout was not verified." }
  }
  const issues = []
  function compare(expected, received, path) {
    if (Array.isArray(expected)) {
      if (!Array.isArray(received) || expected.length !== received.length) {
        issues.push({ path, message: "Array length or type differs from the request." })
        return
      }
      expected.forEach((value, i) => compare(value, received[i], `${path}[${i}]`))
    } else if (expected && typeof expected === "object") {
      if (!received || typeof received !== "object" || Array.isArray(received)) {
        issues.push({ path, message: "Requested object is missing or has a different type." })
        return
      }
      for (const [key, value] of Object.entries(expected)) compare(value, received[key], `${path}.${key}`)
    } else if (expected !== received) {
      issues.push({ path, expected, actual: received ?? null, message: "Value differs from the request." })
    }
  }
  compare(requested, actual, "workout_doc")
  return { status: issues.length ? "mismatch" : "ok", issues, message: issues.length ? "The returned workout differs from the request." : "The returned workout contains the requested fields; export and rendering are not verified." }
}

function directWorkoutWarnings(workout) {
  const warnings = []
  function inspect(steps, prefix = "steps") {
    if (!Array.isArray(steps)) return
    steps.forEach((step, i) => {
      const path = `${prefix}[${i}]`
      if (step?.power?.start != null && step?.power?.end != null && step.power.start !== step.power.end && step.ramp !== true) {
        warnings.push({ type: "power-range-not-ramp", path, message: "Different power start/end values without ramp:true describe a range, not a progressive ramp." })
      }
      inspect(step?.steps, `${path}.steps`)
    })
  }
  inspect(workout?.steps)
  return warnings
}

// Breaking change from the pre-validation feature: this used to resolve to
// the bare Intervals event object. It now always returns
// { event, warnings, verification } — callers reading the tool result must
// unwrap `.event` to get what used to be the whole response.
export async function handleAddOrUpdateEvent(args, apiKey, { addOrUpdateEvent = addOrUpdateEventApi } = {}) {
  // Only the text-description path is parsed server-side, so only it needs guarding.
  const parsed = args.workout_doc === undefined ? parseWorkoutText(args.description) : null

  if (parsed && args.strict && parsed.warnings.length > 0) {
    return {
      aborted: true,
      warnings: parsed.warnings,
      message: `Aborted without writing: ${parsed.warnings.length} warning(s) found in 'description' and strict=true. Fix the text, switch to 'workout_doc', or resend with strict=false to write anyway.`,
    }
  }

  const startDate = args.start_date || dateStr()
  const eventData = {
    start_date_local: `${startDate}T00:00:00`,
    category: "WORKOUT",
    name: args.name,
    description: args.description ?? null,
    type: args.workout_type,
    moving_time: args.moving_time,
    distance: args.distance,
  }
  if (args.workout_doc !== undefined) eventData.workout_doc = args.workout_doc

  const event = await addOrUpdateEvent(resolveAthleteId(args), apiKey, eventData, args.event_id)

  const verification = parsed
    ? verifyWorkoutDoc(parsed, event?.workout_doc)
    : verifyDirectWorkout(args.workout_doc, event?.workout_doc)

  return { event, warnings: parsed?.warnings ?? directWorkoutWarnings(args.workout_doc), verification }
}
