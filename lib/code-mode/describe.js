import { operations } from './contract.js'

export function describe(path = '') {
  if (path === 'activity.best') return { path, signature: 'activity.best(metric, durationOrDistance, count): Promise<BestEfforts>', description: 'Find the best intervals within an activity using Intervals.icu. Metrics: power, speed, pace, heartRate, cadence. Durations: 5s, 5m, 1h. Distances: 5km. Count: 1 to 100. Returns { metric, unit, efforts }. Each effort has value, start_index, end_index, duration and distance. Pace value is seconds per km; original Intervals fields are preserved.', example: 'const activity = await gregaria.activities.get("i123"); return await activity.best("power", "5s", 3);' }
  const entries = Object.entries(operations).filter(([name]) => !path || name === path || name.startsWith(path + '.'))
  if (!entries.length) throw new Error('Unknown API path')
  if (!path) return { usage: 'Call await gregaria.<method>(...args); return JSON-serializable data. Use describe with a path for details.', objects: [...new Set(entries.map(([name]) => name.split('.')[0]))] }
  return { path, ...(path === 'activities' || path === 'activities.get' ? { activityMethods: 'Activities returned by get have activity.best(metric, durationOrDistance, count). Use describe({path: \"activity.best\"}) for details.' } : {}), types: 'DateRange = { start?: string; end?: string; days?: number; limit?: number }; dates use YYYY-MM-DD.', methods: entries.map(([name, op]) => ({ name, signature: op.signature, effect: op.write ? 'write (host authorization required)' : 'read' })) }
}
