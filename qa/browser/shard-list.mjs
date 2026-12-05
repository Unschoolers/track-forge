// Balance shards using measured durations; discovery still includes new tests.
// Playwright discovers the tests, so additions are included automatically.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { planBrowserShard } from './shardPlan.mjs'

const [shardText, totalText, output] = process.argv.slice(2)
const shard = Number(shardText)
const total = Number(totalText)
// Fail before starting Playwright discovery for an invalid runner request.
if (!output || !Number.isInteger(shard) || !Number.isInteger(total) ||
    shard < 1 || shard > total) {
  throw new Error('Usage: node qa/browser/shard-list.mjs <shard> <total> <output>')
}

const discovery = JSON.parse(execFileSync(process.execPath, [
  'node_modules/playwright/cli.js', 'test', '--config=playwright.mobile.config.mjs',
  '--list', '--reporter=json',
], { encoding: 'utf8' }))
const { durationsMs } = JSON.parse(readFileSync(new URL('./shard-timings.json', import.meta.url), 'utf8'))
const { selected, total: testCount, estimatedMs, measuredCount } = planBrowserShard(discovery.suites, shard, total, durationsMs)
if (Object.keys(durationsMs).length && measuredCount === 0) {
  throw new Error('No browser timing keys matched discovery; check reporter paths before running unbalanced shards')
}
writeFileSync(output, `${selected.join('\n')}\n`)
console.log(`Selected ${selected.length} of ${testCount} tests for shard ${shard}/${total} (estimated ${Math.round(estimatedMs / 1000)}s; ${measuredCount}/${testCount} measured)`)
