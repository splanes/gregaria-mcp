import { z } from 'zod'
import { ctx, run } from '../tools/shared.js'
import { describe } from './describe.js'
import { dispatch, operations } from './contract.js'
import { executeCode } from './sandbox.js'

export function registerCodeModeTools(server) {
  server.tool('describe', 'Discover the Gregaria JavaScript API progressively.', {
    path: z.string().optional(),
  }, async ({ path }) => run(() => describe(path)))

  server.tool('execute', 'Run JavaScript using the discovered gregaria API. Write operations change data; confirm intended changes with the user before writing.', {
    code: z.string().max(50000),
  }, async ({ code }, extra) => run(async () => {
    const { apiKey } = ctx(extra)
    const allowWrites = process.env.GREGARIA_CODE_MODE_ALLOW_WRITES !== 'false'
    return executeCode(code, (path, args) => dispatch(path, args, { apiKey, allowWrites }), Object.keys(operations))
  }))
}
