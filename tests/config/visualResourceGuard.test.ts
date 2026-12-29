import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('validates resource admission and Linux lease behavior without Chromium', () => {
  expect(() => execFileSync(process.execPath, ['--test', 'qa/visual/resource-guard.test.mjs'], { encoding: 'utf8' })).not.toThrow()
})
