import { z } from 'zod'
import * as api from '../intervals/index.js'
import { handleAddOrUpdateEvent } from '../tools/add-or-update-event.js'
import { getBestEfforts } from './best.js'

const id = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const range = z.object({ start: date.optional(), end: date.optional(), days: z.number().int().positive().max(365).optional(), limit: z.number().int().positive().max(500).optional() }).strict().default({})
const fields = z.record(z.unknown())
const scale = z.number().int().min(1).max(4)
const wellnessFields = z.object({ soreness: scale.optional(), fatigue: scale.optional(), stress: scale.optional(), mood: scale.optional(), motivation: scale.optional(), injury: scale.optional(), sleepQuality: scale.optional(), weight: z.number().positive().optional(), notes: z.string().optional() }).strict().refine(v => Object.keys(v).length > 0, 'At least one field is required')
const op = (signature, schema, call, write = false) => ({ signature, schema, call, write })
export const operations = {
  'athlete.get': op('(): Promise<Athlete>', z.tuple([]), (a, k) => api.getAthleteInfo('0', k)),
  'athlete.getPowerCurve': op('(): Promise<unknown>', z.tuple([]), (a, k) => api.getPowerCurve('0', k)),
  'athlete.getFitness': op('(): Promise<unknown>', z.tuple([]), (a, k) => api.getFitnessSummary('0', k)),
  'activities.list': op('(range?: DateRange): Promise<Activity[]>', z.tuple([range.optional()]), ([r], k) => api.getActivities('0', k, r)),
  'activities.get': op('(id: string): Promise<Activity>', z.tuple([id]), ([i], k) => api.getActivityDetails(i, k)),
  'activities.best': op('(id: string, metric: string, durationOrDistance: string, count: number): Promise<BestEfforts>', z.tuple([id, z.string(), z.string().max(32), z.number().int().min(1).max(100)]), ([i, metric, span, count], k) => getBestEfforts(i, k, metric, span, count)),
  'activities.getIntervals': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.getActivityIntervals(i, k)),
  'activities.getStreams': op('(id: string, types?: string[]): Promise<ActivityStream[]>', z.tuple([id, z.array(z.string().regex(/^[a-zA-Z0-9_]+$/).max(64)).min(1).max(20).optional()]), ([i, types], k) => api.getFullActivityStreams(i, k, { types })),
  'activities.getIntervalStats': op('(id: string, startIndex: number, endIndex: number): Promise<IntervalStats>', z.tuple([id, z.number().int().nonnegative(), z.number().int().positive()]).refine(([, start, end]) => end > start, 'endIndex must be greater than startIndex'), ([i, start, end], k) => api.getActivityIntervalStats(i, k, start, end)),
  'activities.messages.list': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.getActivityMessages(i, k)),
  'activities.messages.add': op('(id: string, text: string): Promise<unknown>', z.tuple([id, z.string().min(1)]), ([i, t], k) => api.postActivityMessage(i, k, t), true),
  'activities.update': op('(id: string, fields: object): Promise<unknown>', z.tuple([id, z.object({name:z.string().optional(), description:z.string().optional(), type:z.string().optional()}).strict()]), ([i, f], k) => api.updateActivity(i, k, f), true),
  'activities.updateInterval': op('(activityId: string, intervalId: string, range: object): Promise<unknown>', z.tuple([id, z.string().regex(/^-?\d+$/), z.object({startIndex:z.number().int().nonnegative(), endIndex:z.number().int().positive()}).strict().refine(v => v.startIndex < v.endIndex)]), ([i, n, r], k) => api.updateActivityInterval(i, n, k, r), true),
  'activities.delete': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.deleteActivity(i, k), true),
  'wellness.list': op('(range?: DateRange): Promise<unknown>', z.tuple([range.optional()]), ([r], k) => api.getWellness('0', k, r)),
  'wellness.update': op('(date: string, fields: object): Promise<unknown>', z.tuple([date, wellnessFields]), ([d, f], k) => { const { notes, ...rest } = f; return api.updateWellness('0', k, d, notes === undefined ? rest : { ...rest, comments: notes }) }, true),
  'events.list': op('(range?: DateRange): Promise<unknown>', z.tuple([range.optional()]), ([r], k) => api.getEvents('0', k, r)),
  'events.get': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.getEventById('0', i, k)),
  'events.create': op('(event: object): Promise<unknown>', z.tuple([z.object({name:z.string(), workout_type:z.string(), start_date:date.optional(), description:z.string().optional(), workout_doc:fields.optional(), moving_time:z.number().positive().optional(), distance:z.number().positive().optional()}).strict()]), ([e], k) => handleAddOrUpdateEvent(e, k), true),
  'events.update': op('(event: object): Promise<unknown>', z.tuple([z.object({event_id:id, name:z.string(), workout_type:z.string(), start_date:date.optional(), description:z.string().optional(), workout_doc:fields.optional(), moving_time:z.number().positive().optional(), distance:z.number().positive().optional()}).strict()]), ([e], k) => handleAddOrUpdateEvent(e, k), true),
  'events.delete': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.deleteEvent('0', i, k), true),
}
export async function dispatch(path, args, context) {
  const operation = operations[path]
  if (!Object.hasOwn(operations, path)) throw new Error('Unknown operation')
  if (operation.write && !context.allowWrites) throw new Error('Write operations require host authorization')
  return operation.call(operation.schema.parse(args), context.apiKey)
}
