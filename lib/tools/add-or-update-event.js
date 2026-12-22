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

// Intervals builds its visible chart from the description. Sending only
// workout_doc on update can leave a stale description and a stale chart.
function describeSimpleWorkout(workout) {
  if (!Array.isArray(workout?.steps) || workout.steps.length === 0) {
    throw new Error("A structured update needs workout steps or an explicit description.")
  }
  const docKeys = new Set(["steps", "duration"])
  if (Object.keys(workout).some(key => !docKeys.has(key))) {
    throw new Error("This workout contains fields that cannot be represented safely; supply an explicit Intervals description.")
  }
  let total = 0
  const lines = workout.steps.map((step) => {
    const allowed = new Set(["duration", "power", "ramp", "warmup", "cooldown"])
    if (!step || Object.keys(step).some(key => !allowed.has(key)) || !Number.isInteger(step.duration) || step.duration <= 0) {
      throw new Error("This workout step cannot be represented safely; supply an explicit Intervals description.")
    }
    const power = step.power
    if (!power || !["%ftp", "w"].includes(power.units) || Object.keys(power).some(key => !["units", "value", "start", "end"].includes(key))) {
      throw new Error("This power target cannot be represented safely; supply an explicit Intervals description.")
    }
    const suffix = power.units === "%ftp" ? "%" : "w"
    const value = Number.isFinite(power.value) && power.value > 0 ? `${power.value}${suffix}` : null
    const range = Number.isFinite(power.start) && Number.isFinite(power.end) && power.start > 0 && power.end > 0 ? `${power.start}-${power.end}${suffix}` : null
    if ((!value && !range) || (value && range) || (step.ramp && !range)) throw new Error("Invalid power target in workout step.")
    total += step.duration
    const heading = step.warmup ? "Warmup\n" : step.cooldown ? "Cooldown\n" : ""
    return `${heading}- ${step.duration}s ${step.ramp ? "ramp " : ""}${value || range}`
  })
  if (workout.duration !== undefined && workout.duration !== total) throw new Error("workout_doc duration does not match its steps.")
  return lines.join("\n\n")
}

// Breaking change from the pre-validation feature: this used to resolve to
// the bare Intervals event object. It now always returns
// { event, warnings, verification } — callers reading the tool result must
// unwrap `.event` to get what used to be the whole response.
export async function handleAddOrUpdateEvent(args, apiKey, { addOrUpdateEvent = addOrUpdateEventApi } = {}) {
  // Only the text-description path is parsed server-side, so only it needs guarding.
  const updating = args.event_id !== undefined
  const updateDescription = updating && args.workout_doc !== undefined
    ? (args.description ?? describeSimpleWorkout(args.workout_doc))
    : args.description
  const parsed = args.workout_doc === undefined ? parseWorkoutText(updateDescription) : null

  if (parsed && args.strict && parsed.warnings.length > 0) {
    return {
      aborted: true,
      warnings: parsed.warnings,
      message: `Aborted without writing: ${parsed.warnings.length} warning(s) found in 'description' and strict=true. Fix the text, switch to 'workout_doc', or resend with strict=false to write anyway.`,
    }
  }

  const eventData = updating ? {} : { category: "WORKOUT" }
  if (args.start_date !== undefined || !updating) eventData.start_date_local = `${args.start_date || dateStr()}T00:00:00`
  if (args.name !== undefined) eventData.name = args.name
  if (args.workout_type !== undefined) eventData.type = args.workout_type
  if (args.moving_time !== undefined) eventData.moving_time = args.moving_time
  if (args.distance !== undefined) eventData.distance = args.distance
  if (updateDescription !== undefined || !updating) eventData.description = updateDescription ?? null
  // For updates, Intervals must parse the new description to regenerate the chart.
  if (!updating && args.workout_doc !== undefined) eventData.workout_doc = args.workout_doc

  const event = await addOrUpdateEvent(resolveAthleteId(args), apiKey, eventData, args.event_id)

  const verification = parsed
    ? verifyWorkoutDoc(parsed, event?.workout_doc)
    : verifyDirectWorkout(args.workout_doc, event?.workout_doc)

  return { event, warnings: parsed?.warnings ?? directWorkoutWarnings(args.workout_doc), verification }
}
