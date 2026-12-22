// Activities: listing, detail, intervals, streams (with truncated preview),
// messages, and the mutations (update/delete activity and intervals).
import { subDays, format } from "date-fns"
import { get, post, put, del } from "./client.js"

function dateRange(days) {
  const newest = format(new Date(), "yyyy-MM-dd")
  const oldest = format(subDays(new Date(), days), "yyyy-MM-dd")
  return { oldest, newest }
}

// Recent activities (load).
export function getActivities(athleteId, apiKey, { start, end, days = 14, limit } = {}) {
  const r = start && end ? { oldest: start, newest: end } : dateRange(days)
  return get(`/athlete/${athleteId}/activities`, apiKey, { params: { ...r, limit } })
}

export function getActivityDetails(activityId, apiKey) {
  return get(`/activity/${activityId}`, apiKey)
}

export function getActivityIntervals(activityId, apiKey) {
  return get(`/activity/${activityId}/intervals`, apiKey)
}

const STREAM_PREVIEW_THRESHOLD = 10
const DEFAULT_STREAM_TYPES = "time,watts,heartrate,cadence,altitude,distance,velocity_smooth"

// Truncates arrays of thousands of points down to first 5 + last 5 so the
// response size doesn't blow up (the one safeguard ported over from the Python version).
function truncateStream(stream) {
  const { data, ...rest } = stream
  if (!Array.isArray(data) || data.length <= STREAM_PREVIEW_THRESHOLD) return stream
  return {
    ...rest,
    dataPointCount: data.length,
    dataPreview: { first5: data.slice(0, 5), last5: data.slice(-5) },
  }
}

export async function getActivityStreams(activityId, apiKey, { types } = {}) {
  const params = { types: types || DEFAULT_STREAM_TYPES }
  const streams = await get(`/activity/${activityId}/streams`, apiKey, { params })
  if (!Array.isArray(streams)) return streams
  return streams.map(truncateStream)
}

// Full streams are intended for processing inside Code Mode, not direct MCP output.
export async function getFullActivityStreams(activityId, apiKey, { types } = {}) {
  const streams = await get(`/activity/${activityId}/streams`, apiKey, {
    params: { types: types?.join(',') || DEFAULT_STREAM_TYPES },
  })
  if (!Array.isArray(streams)) throw new Error('Unexpected stream response from Intervals')
  if (JSON.stringify(streams).length > 4_000_000) {
    throw new Error('Streams exceed the execution limit; request fewer stream types.')
  }
  return streams
}

export function getActivityIntervalStats(activityId, apiKey, startIndex, endIndex) {
  return get(`/activity/${activityId}/interval-stats`, apiKey, {
    params: { start_index: startIndex, end_index: endIndex },
  })
}

export function getActivityMessages(activityId, apiKey, { sinceId } = {}) {
  return get(`/activity/${activityId}/messages`, apiKey, { params: sinceId ? { sinceId } : {} })
}

export function postActivityMessage(activityId, apiKey, text) {
  return post(`/activity/${activityId}/messages`, apiKey, { content: text })
}

export function updateActivity(activityId, apiKey, fields) {
  return put(`/activity/${activityId}`, apiKey, fields)
}

export function deleteActivity(activityId, apiKey) {
  return del(`/activity/${activityId}`, apiKey)
}

export function updateActivityInterval(activityId, intervalId, apiKey, { startIndex, endIndex }) {
  return put(`/activity/${activityId}/intervals/${intervalId}`, apiKey, {
    start_index: startIndex,
    end_index: endIndex,
  })
}
