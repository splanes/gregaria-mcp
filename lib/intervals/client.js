// Base HTTP client for Intervals.icu. The "apiKey" each function receives is
// one of two things, tagged by prefix so this is the only place that needs to
// know the difference (see app/api/[transport]/route.js):
//   - unprefixed: an Intervals.icu OAuth access token forwarded by Claude
//     (stateless relay) → sent as `Authorization: Bearer <token>`.
//   - API_KEY_PREFIX + key: a personal Intervals.icu API key (dual-mode,
//     e.g. Open WebUI via `?auth=apikey`) → Intervals only accepts those over
//     HTTP Basic auth, username "API_KEY" (forum.intervals.icu/t/api-access-to-intervals-icu/609),
//     so it's converted here.
// 10s timeout and HTTP errors mapped to clear messages.
import { AsyncLocalStorage } from "node:async_hooks"

// Code Mode tracks requests per write operation, including compound writes.
export const writeObserver = new AsyncLocalStorage()

const BASE = "https://intervals.icu/api/v1"
const TIMEOUT_MS = 10_000
const MIN_INTERVAL_MS = 150
const MAX_RETRIES = 2
let nextRequestAt = 0
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function throttle() {
  const now = Date.now()
  const slot = Math.max(now, nextRequestAt)
  nextRequestAt = slot + MIN_INTERVAL_MS
  if (slot > now) await sleep(slot - now)
}

function retryDelay(response, attempt) {
  const header = response.headers.get("retry-after")
  const seconds = Number(header)
  const dateDelay = Date.parse(header) - Date.now()
  const delay = header && Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(dateDelay) ? dateDelay : 250 * 2 ** attempt
  return Math.min(3000, Math.max(0, delay))
}
export const API_KEY_PREFIX = "apikey:"

function authHeader(apiKey) {
  if (apiKey.startsWith(API_KEY_PREFIX)) {
    const key = apiKey.slice(API_KEY_PREFIX.length)
    return "Basic " + Buffer.from(`API_KEY:${key}`).toString("base64")
  }
  return "Bearer " + apiKey
}

const ERROR_MESSAGES = {
  401: "401 Unauthorized: Intervals rejected the API key. Check/regenerate your key.",
  403: "403 Forbidden: you don't have permission to access this resource.",
  404: "404 Not Found: the endpoint or ID doesn't exist.",
  422: "422 Unprocessable Entity: invalid parameters or the operation isn't supported.",
  429: "429 Too Many Requests: too many requests in a short time.",
  500: "500 Internal Server Error: Intervals.icu had an internal error.",
  503: "503 Service Unavailable: Intervals.icu might be down or under maintenance.",
}

export async function request(method, path, apiKey, { params = {}, body, ignore404 = false } = {}) {
  const url = new URL(`${BASE}${path}`)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
  }

  const headers = { Authorization: authHeader(apiKey) }
  const init = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    init.body = JSON.stringify(body)
  }

  const observer = method === "GET" ? undefined : writeObserver.getStore()
  let res
  for (let attempt = 0; ; attempt++) {
    await throttle()
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    observer?.startRequest()
    res = await fetch(url, { ...init, signal, ...(observer && { redirect: "error" }) })
    if (res.ok) observer?.acknowledgeRequest()
    if (method !== "GET" || res.status !== 429 || attempt >= MAX_RETRIES) break
    const delay = retryDelay(res, attempt)
    const retryAfter = res.headers.get("retry-after")
    if (retryAfter && ((Number(retryAfter) * 1000 > 3000) || (Date.parse(retryAfter) - Date.now() > 3000))) break
    await sleep(delay)
  }
  if (!res.ok) {
    if (ignore404 && res.status === 404) return null
    const msg = ERROR_MESSAGES[res.status] || `Intervals API error: ${res.status}`
    throw new Error(`${msg} (${method} ${path})`)
  }
  if (res.status === 204) return null
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

export function get(path, apiKey, opts) {
  return request("GET", path, apiKey, opts)
}

export function post(path, apiKey, body, opts) {
  return request("POST", path, apiKey, { ...opts, body })
}

export function put(path, apiKey, body, opts) {
  return request("PUT", path, apiKey, { ...opts, body })
}

export function del(path, apiKey, opts) {
  return request("DELETE", path, apiKey, opts)
}
