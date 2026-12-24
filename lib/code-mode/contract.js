import { z } from 'zod'
import { addDays, format } from 'date-fns'
import { buildActivityAnalysis, buildProgressAnalysis, buildTrainingLoadAnalysis } from '../tools/analysis.js'
import * as api from '../intervals/index.js'
import { handleAddOrUpdateEvent } from '../tools/add-or-update-event.js'
import { getBestEfforts } from './best.js'
import { flattenWellnessFields, timeOfDay, wellnessCustomFields } from '../tools/wellness-custom-fields.js'

const id = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const eventId = z.union([id, z.number().int().nonnegative().safe().transform(String)])
const athleteId = z.string().regex(/^i\d+$/).optional()
const sportName = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const calendarBounds = { start: date.optional(), end: date.optional(), athleteId }
const validDateOrder = ({ start, end }) => !start || !end || start <= end
const recentBounds = { ...calendarBounds, days: z.number().int().positive().max(365).optional() }
const recentRange = (shape) => z.object(shape).strict()
  .refine(r => Boolean(r.start) === Boolean(r.end), 'Provide start and end together, or use days')
  .refine(r => !r.start || r.days === undefined, 'Use either start and end or days')
  .refine(validDateOrder, 'start must be on or before end')
  .optional()
const activitiesRange = recentRange({ ...recentBounds, limit: z.number().int().positive().max(500).optional() })
const wellnessRange = recentRange(recentBounds)
const eventsRange = z.object(calendarBounds).strict().optional()
const eventFields = z.object({
  name: z.string(),
  workout_type: z.string(),
  athlete_id: athleteId,
  start_date: date.optional(),
  description: z.string().optional(),
  workout_doc: z.record(z.unknown()).optional(),
  moving_time: z.number().int().positive().optional(),
  distance: z.number().int().positive().optional(),
  strict: z.boolean().optional(),
}).strict()
const activityFields = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  type: z.string().optional(),
}).strict()
const intervalRange = z.object({
  startIndex: z.number().int().nonnegative(),
  endIndex: z.number().int().positive(),
}).strict().refine(r => r.startIndex < r.endIndex, 'endIndex must be greater than startIndex')
const scale = z.number().int().min(1).max(4)
const wellnessFields = z.object({ soreness: scale.optional(), fatigue: scale.optional(), stress: scale.optional(), mood: scale.optional(), motivation: scale.optional(), injury: scale.optional(), sleepQuality: scale.optional(), BedTime: timeOfDay.optional(), WakeTime: timeOfDay.optional(), weight: z.number().positive().optional(), notes: z.string().optional(), customFields: wellnessCustomFields.optional() }).strict().refine(v => Object.keys(v).some(key => key !== 'customFields') || Object.keys(v.customFields || {}).length > 0, 'At least one field is required')
const athleteOpts = z.object({ athleteId }).strict().optional()
const sportFields = z.object({ ftp: z.number().int().positive().optional(), indoor_ftp: z.number().int().positive().optional(), lthr: z.number().int().positive().optional(), max_hr: z.number().int().positive().optional(), power_zones: z.array(z.number().positive()).optional(), hr_zones: z.array(z.number().positive()).optional(), power_zone_names: z.array(z.string()).optional(), hr_zone_names: z.array(z.string()).optional() }).strict().refine(v => Object.keys(v).length > 0, 'At least one field is required').refine(v => !v.power_zone_names || (v.power_zones && v.power_zone_names.length === v.power_zones.length), 'power_zone_names must match power_zones').refine(v => !v.hr_zone_names || (v.hr_zones && v.hr_zone_names.length === v.hr_zones.length), 'hr_zone_names must match hr_zones')
const whichAthlete = (options) => options?.athleteId || '0'
const op = (signature, schema, call, write = false) => ({ signature, schema, call, write })
export const operations = {
  'athlete.get': op('(options?: { athleteId?: string }): Promise<Athlete>', z.tuple([athleteOpts]), ([o], k) => api.getAthleteInfo(whichAthlete(o), k)),
  'athlete.getPowerCurve': op('(options?: { period?: string; type?: string; athleteId?: string }): Promise<unknown>', z.tuple([z.object({ period: z.string().optional(), type: z.string().optional(), athleteId }).strict().optional()]), ([o], k) => api.getPowerCurve(whichAthlete(o), k, o)),
  'athlete.getFitness': op('(options?: { days?: number; athleteId?: string }): Promise<unknown>', z.tuple([z.object({ days: z.number().int().positive().max(365).optional(), athleteId }).strict().optional()]), ([o], k) => api.getFitnessSummary(whichAthlete(o), k, o)),
  'athlete.getSportSettings': op('(sport: string, options?: { athleteId?: string }): Promise<unknown>', z.tuple([sportName, athleteOpts]), ([sport, o], k) => api.getAthleteSportSettings(whichAthlete(o), k, sport)),
  'athlete.updateSportSettings': op('(sport: string, fields: SportSettingsUpdate, options?: { athleteId?: string }): Promise<unknown>', z.tuple([sportName, sportFields, athleteOpts]), async ([sport, f, o], k) => { const athlete = whichAthlete(o); const current = await api.getAthleteSportSettings(athlete, k, sport); return api.updateSportSettings(athlete, k, current.id, f) }, true),
  'activities.list': op('(range?: { start?: string; end?: string; days?: number; limit?: number; athleteId?: string }): Promise<Activity[]>', z.tuple([activitiesRange]), ([r], k) => api.getActivities(whichAthlete(r), k, r)),
  'activities.get': op('(id: string): Promise<Activity>', z.tuple([id]), ([i], k) => api.getActivityDetails(i, k)),
  'activities.best': op('(id: string, metric: string, durationOrDistance: string, count: number): Promise<BestEfforts>', z.tuple([id, z.string(), z.string().max(32), z.number().int().min(1).max(100)]), ([i, metric, span, count], k) => getBestEfforts(i, k, metric, span, count)),
  'activities.getIntervals': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.getActivityIntervals(i, k)),
  'activities.getStreams': op('(id: string, types?: string[]): Promise<ActivityStream[]>', z.tuple([id, z.array(z.string().regex(/^[a-zA-Z0-9_]+$/).max(64)).min(1).max(20).optional()]), ([i, types], k) => api.getFullActivityStreams(i, k, { types })),
  'activities.getIntervalStats': op('(id: string, startIndex: number, endIndex: number): Promise<IntervalStats>', z.tuple([id, z.number().int().nonnegative(), z.number().int().positive()]).refine(([, start, end]) => end > start, 'endIndex must be greater than startIndex'), ([i, start, end], k) => api.getActivityIntervalStats(i, k, start, end)),
  'activities.messages.list': op('(id: string, options?: { sinceId?: string }): Promise<unknown>', z.tuple([id, z.object({ sinceId: id.optional() }).strict().optional()]), ([i, o], k) => api.getActivityMessages(i, k, o)),
  'activities.messages.add': op('(id: string, text: string): Promise<unknown>', z.tuple([id, z.string().min(1)]), ([i, t], k) => api.postActivityMessage(i, k, t), true),
  'activities.update': op('(id: string, fields: { name?: string; description?: string; type?: string }): Promise<unknown>', z.tuple([id, activityFields]), ([i, f], k) => api.updateActivity(i, k, f), true),
  'activities.updateInterval': op('(activityId: string, intervalId: string, range: { startIndex: number; endIndex: number }): Promise<unknown>', z.tuple([id, z.string().regex(/^-?\d+$/), intervalRange]), ([i, n, r], k) => api.updateActivityInterval(i, n, k, r), true),
  'activities.delete': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => api.deleteActivity(i, k), true),
  'wellness.list': op('(range?: { start?: string; end?: string; days?: number; athleteId?: string }): Promise<unknown>', z.tuple([wellnessRange]), ([r], k) => api.getWellness(whichAthlete(r), k, r)),
  'wellness.update': op('(date: string, fields: WellnessUpdate, options?: { athleteId?: string }): Promise<unknown>', z.tuple([date, wellnessFields, athleteOpts]), ([d, f, o], k) => { const { notes, customFields, ...rest } = f; const standard = notes === undefined ? rest : { ...rest, comments: notes }; return api.updateWellness(whichAthlete(o), k, d, flattenWellnessFields(standard, customFields)) }, true),
  'events.list': op('(range?: { start?: string; end?: string; athleteId?: string }): Promise<unknown>', z.tuple([eventsRange]), ([r], k) => {
    const now = new Date()
    const bounds = {
      start: r?.start ?? format(now, 'yyyy-MM-dd'),
      end: r?.end ?? format(addDays(now, 30), 'yyyy-MM-dd'),
    }
    if (!validDateOrder(bounds)) throw new Error('start must be on or before end, including when using a default bound')
    return api.getEvents(whichAthlete(r), k, bounds)
  }),
  'events.get': op('(id: string | number, options?: { athleteId?: string }): Promise<unknown>', z.tuple([eventId, athleteOpts]), ([i, o], k) => api.getEventById(whichAthlete(o), i, k)),
  'events.create': op('(event: WorkoutEvent): Promise<WorkoutWriteResult>', z.tuple([eventFields]), ([e], k) => handleAddOrUpdateEvent(e, k), true),
  'events.update': op('(event: WorkoutEvent & { event_id: string | number }): Promise<WorkoutWriteResult>', z.tuple([eventFields.extend({ event_id: eventId })]), ([e], k) => handleAddOrUpdateEvent(e, k), true),
  'events.delete': op('(id: string | number, options?: { athleteId?: string }): Promise<unknown>', z.tuple([eventId, athleteOpts]), ([i, o], k) => api.deleteEvent(whichAthlete(o), i, k), true),
  'events.deleteByDateRange': op('(range: { start: string; end: string; athleteId?: string }): Promise<unknown>', z.tuple([z.object({ start: date, end: date, athleteId }).strict().refine(r => r.start <= r.end, 'start must precede end')]), ([r], k) => api.deleteEventsByDateRange(whichAthlete(r), k, r), true),
  'analysis.activity': op('(id: string): Promise<unknown>', z.tuple([id]), ([i], k) => buildActivityAnalysis(i, k)),
  'analysis.progress': op('(options?: { days?: number; athleteId?: string }): Promise<unknown>', z.tuple([z.object({ days: z.number().int().positive().max(365).optional(), athleteId }).strict().optional()]), ([o], k) => buildProgressAnalysis(whichAthlete(o), k, o?.days ?? 30)),
  'analysis.trainingLoad': op('(options?: { days?: number; athleteId?: string }): Promise<unknown>', z.tuple([z.object({ days: z.number().int().positive().max(365).optional(), athleteId }).strict().optional()]), ([o], k) => buildTrainingLoadAnalysis(whichAthlete(o), k, o?.days ?? 42)),
}
export async function dispatch(path, args, context) {
  const operation = operations[path]
  if (!Object.hasOwn(operations, path)) throw new Error('Unknown operation')
  if (operation.write && !context.allowWrites) throw new Error('Write operations require host authorization')
  const normalized = [...args]
  const tuple = operation.schema._def.schema || operation.schema
  const items = tuple._def.items || []
  while (normalized.length < items.length && items[normalized.length].isOptional()) normalized.push(undefined)
  return operation.call(operation.schema.parse(normalized), context.apiKey)
}
