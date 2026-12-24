import { operations } from './contract.js'

const activityMethods = {
  'activity.best': {
    signature: '(metric: string, durationOrDistance: string, count: number): Promise<BestEfforts>',
    description: 'Find the best efforts within an activity using Intervals.icu. Metrics: power, speed, pace, heartRate, cadence. Durations: 5s, 5m, 1h. Distances: 5km. Count: 1 to 100. Returns { metric, unit, efforts }. Each effort has value, start_index, end_index, duration and distance. Pace value is seconds per km. Original Intervals fields are preserved.',
    example: 'const activity = await gregaria.activities.get("i123"); return await activity.best("power", "5s", 3);',
  },
  'activity.streams': {
    signature: '(types?: string[]): Promise<Record<string, (number | null)[]>>',
    description: 'Get complete time series indexed by stream type. Streams share sample indices. Time is measured in elapsed seconds and can jump during pauses. Available types depend on the activity. Request only the types you need to stay within execution limits.',
    example: 'const activity = await gregaria.activities.get("i123"); const streams = await activity.streams(["time", "watts"]); return { samples: streams.time.length };',
  },
  'activity.stats': {
    signature: '(startIndex: number, endIndex: number): Promise<IntervalStats>',
    description: 'Get native Intervals statistics for a sample-index range, including elapsed_time, distance, average_watts, weighted_average_watts, average_heartrate and max_heartrate. The end index must be greater than the start index.',
    example: 'const activity = await gregaria.activities.get("i123"); return await activity.stats(100, 2500);',
  },
}

const recentDateOptions = 'Use both start and end (YYYY-MM-DD, in chronological order) or days (1–365). Defaults to the last 14 days through today.'
const workoutFields = 'WorkoutEvent requires name and workout_type (e.g. Ride or VirtualRide). Optional fields are start_date (YYYY-MM-DD), description, workout_doc, moving_time (seconds), distance (meters), strict (boolean), and athlete_id (defaults to the authenticated athlete). A supplied date is stored at midnight. Power targets can use units "%ftp". Set ramp: true for a progression between start and end targets. Without ramp: true, those targets express a range.'
export const executionFailure = 'Await Gregaria calls to handle rejections with try/catch or Promise.allSettled. An error that escapes the script fails execute. When a write operation starts, a second content block reports its outcome, including writes whose effects are uncertain. Ignored rejections may go undetected.'

const workoutResult = 'Inspect warnings and verification.status in the returned { event, warnings, verification }. Verification compares the returned workout to the request. With strict: true and no workout_doc, text preflight warnings cause { aborted: true, warnings, message } before the write.'

const details = {
  'athlete.get': {
    description: 'Get the authenticated athlete or supply athleteId to select another athlete.',
    example: 'return await gregaria.athlete.get();',
  },
  'athlete.getPowerCurve': {
    description: 'Get the power curve. Period defaults to 42d and type to Ride.',
    example: 'return await gregaria.athlete.getPowerCurve({ period: "90d", type: "Ride" });',
  },
  'athlete.getFitness': {
    description: 'Get CTL, ATL and form. Defaults to 42 days.',
    example: 'return await gregaria.athlete.getFitness({ days: 30 });',
  },
  'athlete.getSportSettings': {
    description: 'Get settings for a sport. Related sports can share settings.',
    example: 'return await gregaria.athlete.getSportSettings("Ride");',
  },
  'athlete.updateSportSettings': {
    description: 'Update supplied fields: ftp and indoor_ftp in watts, lthr and max_hr in bpm, power_zones as a list of FTP percentages, hr_zones as a list of bpm values. Optional lists power_zone_names and hr_zone_names must match their corresponding supplied zones. Related sports can share settings.',
    example: 'return await gregaria.athlete.updateSportSettings("Ride", { ftp: 230 });',
  },
  'activities.list': {
    description: `List activities. ${recentDateOptions} Use limit (1–500) to cap the result.`,
    example: 'return await gregaria.activities.list({ days: 7, limit: 20 });',
  },
  'activities.get': {
    description: 'Get an activity by ID. The returned activity also exposes best(), streams(), and stats().',
    seeAlso: ['activity.best', 'activity.streams', 'activity.stats'],
    example: 'return await gregaria.activities.get("i123");',
  },
  'activities.best': {
    description: activityMethods['activity.best'].description,
    example: 'return await gregaria.activities.best("i123", "power", "5s", 3);',
  },
  'activities.getIntervals': {
    description: 'Get recorded intervals for an activity.',
    example: 'return await gregaria.activities.getIntervals("i123");',
  },
  'activities.getStreams': {
    description: 'Get complete sampled streams as an array of stream objects. Process them in execute and return a compact summary. Request specific types to stay within execution limits.',
    example: 'return await gregaria.activities.getStreams("i123", ["time", "watts"]).then(streams => streams.map(s => ({ type: s.type, samples: s.data.length })));',
  },
  'activities.getIntervalStats': {
    description: activityMethods['activity.stats'].description,
    example: 'return await gregaria.activities.getIntervalStats("i123", 100, 2500);',
  },
  'activities.messages.list': {
    description: 'List activity messages. sinceId returns messages after that ID.',
    example: 'return await gregaria.activities.messages.list("i123", { sinceId: "10" });',
  },
  'activities.messages.add': {
    description: 'Post a message on an activity.',
    example: 'return await gregaria.activities.messages.add("i123", "Well paced.");',
  },
  'activities.update': {
    description: 'Update an activity’s metadata. Supply the fields you want to change: name, description, or type (e.g. Ride, Run, Swim).',
    example: 'return await gregaria.activities.update("i123", { name: "Endurance ride", type: "Ride" });',
  },
  'activities.updateInterval': {
    description: 'Edit an existing interval by its numeric ID as a string, or create an interval using a negative ID such as "-1". Supply integer sample indices from the activity streams. startIndex must be at least zero, and endIndex must be greater than startIndex.',
    example: 'return await gregaria.activities.updateInterval("i123", "-1", { startIndex: 100, endIndex: 2500 });',
  },
  'activities.delete': {
    description: 'Permanently delete an activity. Use only on explicit user instruction.',
    example: 'return await gregaria.activities.delete("i123");',
  },
  'wellness.list': {
    description: `List wellness records. ${recentDateOptions}`,
    example: 'return await gregaria.wellness.list({ days: 7 });',
  },
  'wellness.update': {
    description: 'Update supplied wellness fields on a date (YYYY-MM-DD). soreness, fatigue, stress, mood, motivation, injury and sleepQuality use 1–4 (1 good, 4 bad). BedTime and WakeTime are optional local times in HH:mm 24-hour format. Weight is in kg, and notes are text. customFields optionally accepts user-defined field names mapped to string, number, or boolean values; names cannot duplicate top-level fields, collide with standard wellness fields or use prototype or sensitive names. Custom fields are flattened into the Intervals wellness update.',
    example: 'return await gregaria.wellness.update("2026-12-22", { BedTime: "22:30", WakeTime: "06:30" });',
  },
  'events.list': {
    description: 'List calendar events, including workouts and notes. Use start and end in YYYY-MM-DD. The default start is today, and the default end is 30 days from today.',
    example: 'return await gregaria.events.list({ start: "2026-12-20", end: "2026-12-27" });',
  },
  'events.get': {
    description: 'Get a calendar event by ID.',
    example: 'return await gregaria.events.get("123");',
  },
  'events.create': {
    description: `Create a calendar workout. start_date defaults to today. workout_doc is sent directly to Intervals, but may not generate the description or graph. For a visible chart, use Intervals workout syntax in description and check verification; the text parser can be lossy. ${workoutFields} ${workoutResult}`,
    example: 'return await gregaria.events.create({ name: "Progressive ride", workout_type: "VirtualRide", start_date: "2026-12-22", moving_time: 600, description: "- 10m ramp 50-65%" });',
  },
  'events.update': {
    description: `Update an existing calendar event. Supply event_id alongside name and workout_type. Omitting start_date preserves the existing date. With workout_doc, Gregaria sends a new description so Intervals rebuilds the chart. Gregaria can generate the description for simple power steps. For other steps, supply an explicit Intervals description. A new description replaces the existing description. ${workoutFields} ${workoutResult}`,
    example: 'return await gregaria.events.update({ event_id: "123", name: "Endurance ride", workout_type: "VirtualRide", workout_doc: { steps: [{ duration: 600, power: { value: 70, units: "%ftp" } }] } });',
  },
  'events.delete': {
    description: 'Permanently delete a calendar event. Use only on explicit user instruction.',
    example: 'return await gregaria.events.delete("123");',
  },
  'events.deleteByDateRange': {
    description: 'Permanently delete calendar events within an inclusive date range (YYYY-MM-DD). Use only on explicit user instruction.',
    example: 'return await gregaria.events.deleteByDateRange({ start: "2026-12-20", end: "2026-12-22" });',
  },
  'analysis.activity': {
    description: 'Get activity details, intervals, a stream summary and recent messages.',
    example: 'return await gregaria.analysis.activity("i123");',
  },
  'analysis.progress': {
    description: 'Get activity totals, wellness averages and the power curve. Defaults to 30 days.',
    example: 'return await gregaria.analysis.progress({ days: 30 });',
  },
  'analysis.trainingLoad': {
    description: 'Get training load, planned workouts and recovery with rule-based recommendations. Defaults to 42 days.',
    example: 'return await gregaria.analysis.trainingLoad({ days: 42 });',
  },
}

const allMethods = { ...operations, ...activityMethods }
const objects = [...new Set(Object.keys(operations).map(name => name.split('.')[0]))]

function unknownPath(path) {
  const normalized = path.toLowerCase()
  const [root] = normalized.split('.')
  const candidates = Object.keys(allMethods).filter(name => name.toLowerCase().startsWith(normalized))
  if (candidates.length) return new Error(`Unknown API path ${JSON.stringify(path)}. Try ${candidates.slice(0, 4).join(', ')}.`)
  const group = [...objects, 'activity'].find(name => name.toLowerCase() === root)
  if (group) return new Error(`Unknown API path ${JSON.stringify(path)}. Use describe({ path: "${group}" }) to list its methods.`)
  return new Error(`Unknown API path ${JSON.stringify(path)}. Try describe() or one of: ${objects.join(', ')}.`)
}

export function describe(path = '') {
  if (!path) {
    return {
      usage: 'Call describe({ path: "activities" }) to list methods on an API object, then describe({ path: "activities.list" }) for details. Pass the example as the code in execute and return JSON-serializable data.',
      executionFailure,
      objects: [...objects],
    }
  }
  if (Object.hasOwn(allMethods, path)) {
    const method = allMethods[path]
    return {
      path,
      signature: method.signature,
      effect: method.write ? 'write' : 'read',
      ...details[path],
      ...(Object.hasOwn(activityMethods, path) ? { description: method.description, example: method.example } : {}),
    }
  }

  const prefix = path + '.'
  const entries = Object.entries(allMethods).filter(([name]) => name.startsWith(prefix))
  if (!entries.length) throw unknownPath(path)
  const methods = []
  const nestedObjects = new Set()
  for (const [name, method] of entries) {
    const child = name.slice(prefix.length).split('.')[0]
    if (name === prefix + child) {
      methods.push({ name, signature: method.signature, effect: method.write ? 'write' : 'read' })
    } else {
      nestedObjects.add(prefix + child)
    }
  }
  return {
    path,
    ...(nestedObjects.size ? { objects: [...nestedObjects] } : {}),
    methods,
    ...(path === 'activity' ? { usage: 'Get an activity with gregaria.activities.get(id) before calling its methods.' } : {}),
  }
}
