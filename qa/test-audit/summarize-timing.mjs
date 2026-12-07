import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

const [file, suite, wall] = process.argv.slice(2)
const report = JSON.parse(readFileSync(file, 'utf8'))
if (!report.success || !report.testResults?.length) throw new Error('Incomplete or failed timing run')
const files = report.testResults.map(result => ({
  file: relative(process.cwd(), result.name).replaceAll('\\', '/'),
  durationMs: result.endTime - result.startTime,
  cases: result.assertionResults.map(test => ({ name: test.fullName, status: test.status,
    durationMs: test.duration ?? null, location: test.location ?? null })),
})).sort((a, b) => b.durationMs - a.durationMs)
const summary = { suite, wallSeconds: Number(wall), testFiles: files.length, tests: report.numTotalTests, files }
writeFileSync(file.replace(/\.json$/, '-summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(`Timing ${suite}: ${summary.tests} tests in ${summary.testFiles} files, ${wall}s wall clock.`)
for (const item of files.slice(0, 15)) console.log(`${Math.round(item.durationMs)}ms ${item.file}`)
