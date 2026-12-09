import { appendFile } from 'node:fs/promises'

const key = process.env.MIGRATION_FUNCTION_KEY
const base = process.env.MIGRATION_API_URL?.trim()
if (!key || !base) throw new Error('Migration workflow did not supply its runtime credentials or endpoint.')
const url = new URL(base)
if (url.protocol !== 'https:' || !url.hostname.endsWith('.azurewebsites.net') || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid migration Function App URL.')
const endpoint = new URL('/api/trackforge/migrations/inbox-challenges-v1', url)
const apply = process.env.MIGRATION_APPLY === 'true'
const totals = { accounts: 0, skipped: 0, destinations: 0, pendingRetirements: 0, created: 0, retirements: 0, historicalDuplicates: 0, deferredGroups: 0, retainedHistoricalRows: 0, retired: 0, deleted: 0 }

async function call(body) {
  const result = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(210_000),
    headers: { 'Content-Type': 'application/json', 'x-functions-key': key }, body: JSON.stringify(body) })
  if (!result.ok) {
    // Print only the endpoint's structured diagnostics, never the raw response.
    const body = await result.json().catch(() => null)
    const d = body?.diagnostic
    if (d && typeof d === 'object') {
      const diagnostic = Object.fromEntries(['phase', 'invocationId', 'elapsedMs', 'errorType', 'reason', 'status', 'substatus', 'activityId']
        .filter(name => d[name] !== undefined).map(name => [name, d[name]]))
      console.error('Migration diagnostics:', JSON.stringify(diagnostic))
    }
    throw new Error('Migration endpoint returned HTTP ' + result.status + '; re-run dry run before retrying.')
  }
  return result.json()
}
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid migration result.')
  return value
}
function validPage(plan, after) {
  if (typeof plan.next !== 'string' || !/^\d{1,128}$/.test(plan.next) || (after && plan.next <= after)) throw new Error('Migration account cursor did not advance.')
}

let after
let passes = 0
while (true) {
  if (++passes > 10000) throw new Error('Migration pass limit reached; rerun to continue.')
  console.log('Planning account batch ' + passes)
  const plan = await call({ mode: 'dry-run', ...(after ? { after } : {}) })
  if (plan.done === true) break
  validPage(plan, after)
  if (plan.skipped === true) {
    totals.skipped++
    after = plan.next
    continue
  }
  if (typeof plan.digest !== 'string' || !/^[a-f0-9]{64}$/.test(plan.digest)) throw new Error('Invalid migration plan digest.')
  const operations = count(plan.destinations) + count(plan.retirements) + count(plan.historicalDuplicates)
  if (apply && operations > 0) {
    console.log('Applying verified batch ' + passes)
    const result = await call({ mode: 'apply', ...(after ? { after } : {}), digest: plan.digest })
    if (result.next !== plan.next || count(result.created) + count(result.retired) + count(result.deleted) === 0) throw new Error('Migration did not progress; replan.')
    totals.created += result.created
    totals.retired += result.retired
    totals.deleted += result.deleted
    continue // Replan same account until all bounded operations are complete.
  }
  totals.accounts++
  for (const name of ['destinations', 'pendingRetirements', 'retirements', 'historicalDuplicates', 'deferredGroups', 'retainedHistoricalRows']) totals[name] += count(plan[name])
  after = plan.next
}
const summary = { mode: apply ? 'apply' : 'dry-run', ...totals }
console.log(JSON.stringify(summary))
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
  '### Inbox challenge migration\n\n' + Object.entries(summary).map(([name, value]) => '- **' + name + '**: ' + value).join('\n') + '\n')
