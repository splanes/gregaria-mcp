import { getQuickJS } from 'quickjs-emscripten'

export async function executeCode(code, invoke, paths) {
  if (typeof code !== 'string' || code.length > 50000) throw new Error('Invalid code size')
  const QuickJS = await getQuickJS()
  const runtime = QuickJS.newRuntime()
  const vm = runtime.newContext()
  const deadline = Date.now() + 10000
  let calls = 0
  let acceptingCalls = true
  const outstanding = new Map()
  const completedCalls = []
  let wake
  runtime.setMemoryLimit(32 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  runtime.setInterruptHandler(() => Date.now() >= deadline)
  const timeoutError = () => new Error(outstanding.size
    ? 'Execution timed out. Started host calls may still complete.'
    : 'Execution timed out')
  const canStart = () => acceptingCalls && Date.now() < deadline
  const checkDeadline = () => {
    if (Date.now() >= deadline) throw timeoutError()
  }
  const completeCall = completion => {
    if (!acceptingCalls) return
    completedCalls.push(completion)
    wake?.()
    wake = undefined
  }
  const pump = () => {
    const result = runtime.executePendingJobs()
    if (result.error) result.error.dispose()
    checkDeadline()
  }
  let timer
  try {
    const bridge = vm.newFunction('bridge', (pathHandle, argsHandle) => {
      const deferred = vm.newPromise()
      try {
        const path = vm.getString(pathHandle)
        if (!paths.includes(path) || ++calls > 30 || Date.now() >= deadline) throw new Error('Operation not permitted or execution limit exceeded')
        const args = JSON.parse(vm.getString(argsHandle))
        // Host settlements carry only data. The execution loop owns all VM handles.
        const call = calls
        outstanding.set(call, deferred)
        Promise.resolve()
          .then(() => {
            if (!canStart()) throw timeoutError()
            return invoke(path, args, canStart)
          })
          .then(value => JSON.stringify(value ?? null) ?? 'null')
          .then(
            value => completeCall({ call, value }),
            error => completeCall({ call, error: String(error?.message ?? error) }),
          )
      } catch (error) {
        const message = vm.newError(String(error.message))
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
    const promise = vm.unwrapResult(vm.evalCode(`${setup}\n${decorate}\n(async () => {
      const result = await (async () => { ${code}\n})();
      return result === undefined ? 'null' : JSON.stringify(result);
    })()`))
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(timeoutError()), Math.max(0, deadline - Date.now()))
    })
    try {
      let value
      let finished = false
      for (;;) {
        pump()
        if (!finished) {
          const state = vm.getPromiseState(promise)
          if (state.type !== 'pending') {
            const handle = vm.unwrapResult(state)
            try {
              const serialized = vm.getString(handle)
              if (serialized.length > 1000000) throw new Error('Result too large')
              value = JSON.parse(serialized)
              finished = true
            } finally {
              handle.dispose()
            }
          }
        }

        // A main error exits before any queued calls get another host turn.
        // On success, settle outstanding calls and drain their continuations.
        if (!outstanding.size) {
          if (finished) return value
          await timeout
        }
        if (!completedCalls.length) {
          const completion = new Promise(resolve => { wake = resolve })
          await Promise.race([timeout, completion])
          checkDeadline()
        }
        const completed = completedCalls.shift()
        const deferred = outstanding.get(completed.call)
        const rejected = Object.hasOwn(completed, 'error')
        const result = rejected ? vm.newError(completed.error) : vm.newString(completed.value)
        try {
          if (rejected) deferred.reject(result)
          else deferred.resolve(result)
        } finally {
          result.dispose()
        }
        outstanding.delete(completed.call)
      }
    } finally {
      promise.dispose()
    }
  } finally {
    acceptingCalls = false
    clearTimeout(timer)
    wake = undefined
    for (const deferred of outstanding.values()) deferred.dispose()
    outstanding.clear()
    vm.dispose()
    runtime.dispose()
  }
}
