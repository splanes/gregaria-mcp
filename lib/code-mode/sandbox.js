import { getQuickJS } from 'quickjs-emscripten'

export async function executeCode(code, invoke, paths) {
  if (typeof code !== 'string' || code.length > 50000) throw new Error('Invalid code size')
  const QuickJS = await getQuickJS()
  const runtime = QuickJS.newRuntime()
  const vm = runtime.newContext()
  const deadline = Date.now() + 10000
  let calls = 0
  let alive = true
  const outstanding = new Set()
  runtime.setMemoryLimit(32 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  runtime.setInterruptHandler(() => Date.now() > deadline)
  const pump = () => {
    if (!alive) return
    const result = runtime.executePendingJobs()
    if (result.error) result.error.dispose()
  }
  try {
    const bridge = vm.newFunction('bridge', (pathHandle, argsHandle) => {
      const deferred = vm.newPromise()
      outstanding.add(deferred)
      try {
        const path = vm.getString(pathHandle)
        if (!paths.includes(path) || ++calls > 30 || Date.now() > deadline) throw new Error('Operation not permitted or execution limit exceeded')
        const args = JSON.parse(vm.getString(argsHandle))
        Promise.resolve().then(() => invoke(path, args)).then(value => {
          if (!alive) return
          const result = vm.newString(JSON.stringify(value ?? null))
          outstanding.delete(deferred)
          deferred.resolve(result)
          result.dispose()
          pump()
        }, error => {
          if (!alive) return
          const message = vm.newString(String(error?.message || error))
          outstanding.delete(deferred)
          deferred.reject(message)
          message.dispose()
          pump()
        })
      } catch (error) {
        outstanding.delete(deferred)
        const message = vm.newString(String(error.message))
        deferred.reject(message)
        message.dispose()
      }
      return deferred.handle
    })
    vm.setProp(vm.global, '__bridge', bridge)
    bridge.dispose()
    const setup = `const gregaria = {}; for (const path of ${JSON.stringify(paths)}) { const parts = path.split('.'); let target = gregaria; for (const part of parts.slice(0,-1)) target = target[part] ||= {}; target[parts[parts.length-1]] = async (...args) => JSON.parse(await __bridge(path, JSON.stringify(args))); }`
    const decorate = `
      const originalGet = gregaria.activities && gregaria.activities.get;
      if (originalGet && gregaria.activities.best) {
        gregaria.activities.get = async (id) => {
          const activity = await originalGet(id);
          if (activity && typeof activity === 'object') {
            Object.defineProperties(activity, {
              best: { value: (metric, span, count) => gregaria.activities.best(id, metric, span, count) },
              streams: { value: async (types) => Object.fromEntries((await (types === undefined ? gregaria.activities.getStreams(id) : gregaria.activities.getStreams(id, types))).map(stream => [stream.type, stream.data])) },
              stats: { value: (startIndex, endIndex) => gregaria.activities.getIntervalStats(id, startIndex, endIndex) },
            });
          }
          return activity;
        };
      }`;
    const promise = vm.unwrapResult(vm.evalCode(`${setup}\n${decorate}\n(async () => JSON.stringify(await (async () => { ${code}\n})()))()`))
    const pending = vm.resolvePromise(promise)
    pump()
    let timer
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => { for (const deferred of outstanding) { const message = vm.newString('Execution timed out'); deferred.reject(message); message.dispose() } outstanding.clear(); pump(); reject(new Error('Execution timed out')) }, Math.max(0, deadline - Date.now())) })
    let resolved
    try { resolved = await Promise.race([pending, timeout]) } finally { clearTimeout(timer); promise.dispose() }
    const handle = vm.unwrapResult(resolved)
    try {
      const value = vm.getString(handle)
      if (value.length > 1000000) throw new Error('Result too large')
      return JSON.parse(value)
    } finally { handle.dispose() }
  } finally { alive = false; vm.dispose(); runtime.dispose() }
}
