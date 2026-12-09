import { appendFile } from 'node:fs/promises'

const key = process.env.MIGRATION_FUNCTION_KEY
const base = process.env.MIGRATION_API_URL?.trim()
const id = process.env.MIGRATION_ID
if (!key || !base || !/^[a-z][a-z0-9-]{0,63}$/.test(id ?? '')) throw new Error('Missing or invalid migration runtime configuration.')
const url = new URL(base)
if (url.protocol !== 'https:' || !url.hostname.endsWith('.azurewebsites.net') || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid migration Function App URL.')
const endpoint = new URL('/api/trackforge/migrations/' + id, url)
const apply = process.env.MIGRATION_APPLY === 'true'

async function call(body) {
  const result = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(210_000),
    headers: { 'Content-Type': 'application/json', 'x-functions-key': key }, body: JSON.stringify(body) })
  if (!result.ok) {
    const body = await result.json().catch(() => null)
    const d = body?.diagnostic
    if (d && typeof d === 'object') {
      const diagnostic = Object.fromEntries(['phase', 'invocationId', 'elapsedMs', 'errorType', 'reason', 'status', 'substatus', 'activityId']
        .filter(name => d[name] !== undefined).map(name => [name, d[name]]))
      console.error('Migration diagnostics:', JSON.stringify(diagnostic))
    }
    throw new Error('Migration endpoint returned HTTP ' + result.status + '; review before retrying.')
  }
  return result.json()
}
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid migration count.')
  return value
}
function accumulate(totals, counts) {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) throw new Error('Invalid migration summary.')
  for (const [name, value] of Object.entries(counts)) {
    if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(name)) throw new Error('Invalid migration count name.')
    totals[name] = count((totals[name] ?? 0) + count(value))
  }
}

let after
let batches = 0
let applied = 0
const cursors = new Set()
const remaining = Object.create(null)
const changes = Object.create(null)
for (let pass = 1; ; pass++) {
  if (pass > 10000) throw new Error('Migration pass limit reached; rerun to continue.')
  console.log('Planning batch ' + pass)
  const plan = await call({ mode: 'dry-run', ...(after ? { after } : {}) })
  if (plan.done === true) break
  if (plan.done !== false || typeof plan.next !== 'string' || !plan.next || plan.next.length > 512 ||
      plan.next === after || cursors.has(plan.next) || !/^[a-f0-9]{64}$/.test(plan.digest)) throw new Error('Invalid migration plan or cursor.')
  const operations = count(plan.operations)
  if (apply && operations > 0) {
    console.log('Applying verified batch ' + pass)
    const result = await call({ mode: 'apply', ...(after ? { after } : {}), digest: plan.digest })
    if (result.next !== plan.next || count(result.applied) === 0) throw new Error('Migration did not progress; replan.')
    applied = count(applied + result.applied)
    accumulate(changes, result.counts)
    continue // Replan until this batch has no remaining operations.
  }
  accumulate(remaining, plan.counts)
  batches++
  after = plan.next
  cursors.add(after)
}
const summary = { migration: id, mode: apply ? 'apply' : 'dry-run', batches, applied, remaining, changes }
console.log(JSON.stringify(summary))
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
  '### Database migration\n\n```json\n' + JSON.stringify(summary, null, 2) + '\n```\n')
