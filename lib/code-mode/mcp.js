import { z } from 'zod'
import { ctx, run } from '../tools/shared.js'
import { describe, executionFailure } from './describe.js'
import { dispatch, operations } from './contract.js'
import { executeCode } from './sandbox.js'
import { writeObserver } from '../intervals/client.js'

export function registerCodeModeTools(server) {
  server.tool('describe', 'Discover the Gregaria JavaScript API. Omit path to list objects, give an object path to list methods, or give a method path for its arguments and runnable example.', {
    path: z.string().optional().describe('A path such as "activities", "activities.messages", or "activities.updateInterval".'),
  }, async ({ path }) => run(() => describe(path)))

  server.tool('execute', `Run a JavaScript function body using the gregaria API. Use await for API calls and return JSON-serializable data. Confirm intended changes with the user before writing. ${executionFailure}`, {
    code: z.string().max(50000),
  }, async ({ code }, extra) => {
    const writes = []
    const result = await run(async () => {
      const { apiKey } = ctx(extra)
      const allowWrites = process.env.GREGARIA_CODE_MODE_ALLOW_WRITES !== 'false'
      const context = { apiKey, allowWrites }
      return executeCode(code, async (path, args, canStart) => {
        if (!operations[path].write) return dispatch(path, args, context)
        const write = { operation: path, sent: 0, acknowledged: 0, completed: false }
        writes.push(write)
        const value = await writeObserver.run({
          startRequest() {
            if (!canStart()) throw new Error('Execution ended before sending the write')
            write.sent++
          },
          acknowledgeRequest() {
            write.acknowledged++
          },
        }, () => dispatch(path, args, context))
        write.completed = !value?.aborted
        return value
      }, Object.keys(operations))
    })
    if (writes.length) {
      const effects = writes.map(({ operation, sent, acknowledged, completed }) => {
        // A failed request gives no proof that the upstream write was skipped.
        const uncertain = sent - acknowledged
        const status = uncertain ? 'uncertain' : completed ? 'success' : acknowledged ? 'partial' : 'error'
        return { operation, status, acknowledged, uncertain }
      })
      result.content.push({ type: 'text', text: JSON.stringify({ writes: effects }, null, 2) })
    }
    return result
  })
}
