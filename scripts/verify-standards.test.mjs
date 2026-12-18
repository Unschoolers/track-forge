import { deepEqual } from 'node:assert/strict'
import { test } from 'node:test'
import { failedStandards, standardsChecks } from './verify-standards.mjs'

test('preflight invokes every canonical standards check including backend types and the exact UI base', () => {
  deepEqual(standardsChecks('abc').map(check => check.args), [
    ['run', 'typecheck'],
    ['--prefix', 'apps/api', 'run', 'typecheck'],
    ['run', 'lint'],
    ['run', 'verify:complexity'],
    ['run', 'verify:cognitive'],
    ['run', 'verify:ui', '--', 'abc'],
    ['run', 'verify:seasonal-boundaries'],
  ])
})

test('a failed early check never prevents later standards from reporting', () => {
  const checks = standardsChecks('origin/main')
  const seen = []
  const failures = failedStandards(checks, check => {
    seen.push(check.name)
    return check.name !== 'Frontend types' && check.name !== 'Cognitive complexity'
  })
  deepEqual(seen, checks.map(check => check.name))
  deepEqual(failures, ['Frontend types', 'Cognitive complexity'])
  deepEqual(failedStandards(checks, () => true), [])
})
