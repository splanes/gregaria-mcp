import { get } from '../intervals/client.js'

const streams = { power: 'watts', speed: 'velocity_smooth', pace: 'velocity_smooth', heartRate: 'heartrate', cadence: 'cadence' }

export function bestEffortParams(metric, span, count) {
  const stream = streams[metric]
  if (!stream) throw new Error('Unknown metric. Use power, speed, pace, heartRate, or cadence.')
  const match = /^(\d+(?:\.\d+)?)(s|m|h|km)$/.exec(span)
  if (!match) throw new Error('Use a duration like 5s, 5m, 1h or a distance like 5km.')
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Duration or distance must be positive.')
  const unit = match[2]
  const value = amount * { s: 1, m: 60, h: 3600, km: 1000 }[unit]
  if (!Number.isSafeInteger(value) || value > 10000000) throw new Error('Duration or distance is out of range or too precise.')
  return { stream, [unit === 'km' ? 'distance' : 'duration']: value, count }
}

export async function getBestEfforts(activityId, apiKey, metric, span, count) {
  const result = await get(`/activity/${activityId}/best-efforts`, apiKey, { params: bestEffortParams(metric, span, count) })
  if (!result || !Array.isArray(result.efforts)) return result
  const units = { power: 'W', speed: 'm/s', pace: 's/km', heartRate: 'bpm', cadence: 'rpm' }
  return { ...result, metric, unit: units[metric], efforts: result.efforts.map(effort => ({
    ...effort,
    value: metric === 'pace' ? (effort.average > 0 ? 1000 / effort.average : null) : effort.average,
  })) }
}
