import { z } from "zod"

const standardWellnessKeys = new Set([
  "abdomen", "athleteid", "athlete_id", "atl", "atlload", "avgsleepinghr",
  "baevskysi", "bloodglucose", "bodyfat", "carbohydrates", "comments",
  "ctl", "ctlload", "date", "diastolic", "fatigue", "fattotal", "floorsclimbed",
  "hrv", "hrvsdnn", "hydration", "hydrationvolume", "id", "injury", "kcalconsumed",
  "lactate", "locked", "menstrualphase", "menstrualphasepredicted", "mood", "motivation",
  "notes", "protein", "ramp_rate", "ramprate", "readiness", "respiration", "restinghr",
  "sleepscore", "sleepsecs", "sleepquality", "soreness", "sp02", "sportinfo", "steps",
  "stress", "systolic", "temprestinghr", "tempweight", "updated", "vo2max", "weight", "spo2",
])
const forbiddenKey = /(?:token|secret|password|credential|authorization|cookie|api[._ -]?key|private[._ -]?key|session)/i
const prototypeKeys = new Set(["__proto__", "prototype", "constructor"])

export const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected a time in HH:mm 24-hour format")

export const wellnessCustomFields = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .superRefine((fields, ctx) => {
    for (const key of Object.keys(fields)) {
      if ((key === "BedTime" || key === "WakeTime") && !timeOfDay.safeParse(fields[key]).success) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Expected a time in HH:mm 24-hour format" })
      }
      const normalized = key.toLowerCase()
      if (!/^[a-z][a-z0-9_. -]{0,63}$/i.test(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Custom field names must be 1–64 letters, numbers, spaces, dots, underscores, or hyphens and start with a letter" })
      }
      if (standardWellnessKeys.has(normalized)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Custom field name conflicts with a standard wellness field" })
      }
      if (prototypeKeys.has(normalized) || forbiddenKey.test(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Custom field name is reserved or sensitive" })
      }
    }
  })

export function flattenWellnessFields(standard, customFields) {
  const result = Object.assign(Object.create(null), standard)
  if (customFields) {
    for (const [key, value] of Object.entries(customFields)) {
      if (Object.hasOwn(standard, key)) throw new Error("Duplicate wellness field: " + key)
      result[key] = value
    }
  }
  return result
}
