import { readFileSync } from 'node:fs'

const config = JSON.parse(readFileSync(new URL('./duplication.json', import.meta.url), 'utf8'))
const report = JSON.parse(readFileSync(new URL('../../qa/results/code-quality/duplication/jscpd-report.json', import.meta.url), 'utf8'))
const total = report.statistics?.total
if (!total || !Number.isFinite(total.percentage) || !(total.sources > 0) || !(total.lines > 0)) {
  throw new Error('Missing or empty duplication scan.')
}
if (total.percentage >= config.threshold) {
  throw new Error(`Duplication is ${total.percentage}%; expected strictly below ${config.threshold}%.`)
}
console.log(`Duplication: ${total.percentage}% across ${total.sources} source files.`)
