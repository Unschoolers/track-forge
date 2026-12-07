// Experimental, remote CI only. Collect executed V8 ranges and both branch
// outcomes per case. No production instrumentation or changes to the test runner.
import { Session } from 'node:inspector'
import { promisify } from 'node:util'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { beforeAll, beforeEach, afterEach, afterAll, expect } from 'vitest'

const root = process.cwd()
const output = resolve(root, 'qa/results/suite-compression/traces')
const session = new Session()
const dictionary = new Map()
const cases = []
const files = new Set()
const urls = new Set()
let active = false
let busy = false
const post = promisify(session.post.bind(session))

function relativeSource(raw) {
  let path = raw.split('?')[0]
  if (path.startsWith('file:')) path = fileURLToPath(path)
  if (path.startsWith('/@fs/')) path = path.slice(4)
  const local = relative(root, path).replaceAll('\\', '/')
  return /^(src\/|apps\/admin\/src\/).*\.ts$/.test(local) && !local.startsWith('src/vendor/') ? local : null
}

function traceRanges(scripts) {
  const ids = new Set()
  for (const script of scripts) {
    if (urls.size < 40 && script.url) urls.add(script.url)
    const file = relativeSource(script.url)
    if (!file) continue
    for (const fn of script.functions) {
      const entry = fn.ranges[0]
      if (!entry?.count) continue
      for (const range of fn.ranges) {
        // Preserve observed taken/not-taken branch outcomes and distinguish
        // one execution from repeated execution. Counts are not an oracle.
        const bucket = range.count === 0 ? 0 : range.count === 1 ? 1 : 2
        const key = JSON.stringify([file, entry.startOffset, entry.endOffset, range.startOffset, range.endOffset, bucket])
        if (!dictionary.has(key)) dictionary.set(key, dictionary.size)
        ids.add(dictionary.get(key))
      }
    }
  }
  return [...ids].sort((a, b) => a - b)
}

beforeAll(async () => {
  session.connect()
  await post('Profiler.enable')
  await post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  active = true
})
beforeEach(async () => {
  if (!active || busy) throw new Error('Coverage trace requires sequential cases in each worker')
  busy = true
  await post('Profiler.takePreciseCoverage')
})
afterEach(async context => {
  if (!busy) throw new Error('Missing coverage start')
  const { result } = await post('Profiler.takePreciseCoverage')
  const task = context.task
  const path = task.file?.filepath ?? expect.getState().testPath
  if (!path || !task.name) throw new Error('Missing Vitest case identity')
  const file = relative(root, path).replaceAll('\\', '/')
  if (!file.startsWith('tests/')) throw new Error('Unexpected test path: ' + file)
  files.add(file)
  cases.push({ file, title: task.name, ranges: traceRanges(result) })
  busy = false
})
afterAll(async () => {
  if (!active) return
  await post('Profiler.stopPreciseCoverage')
  await post('Profiler.disable')
  session.disconnect()
  active = false
  if (!cases.length) return
  if (files.size !== 1) throw new Error('Trace worker mixed test files')
  mkdirSync(output, { recursive: true })
  const file = [...files][0]
  const name = createHash('sha256').update(file).digest('hex') + '.json.gz'
  writeFileSync(resolve(output, name), gzipSync(JSON.stringify({ file, keys: [...dictionary.keys()], cases, sampleUrls: [...urls] })))
})
